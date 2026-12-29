using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using ChargePilotAgent.Core;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ChargePilotAgent;

internal sealed class RemoteScriptWorker(
    ConfigurationStore configurationStore,
    ChargePilotApiClient apiClient,
    ILogger<RemoteScriptWorker> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(25);
    private const int OutputReadBufferChars = 2_048;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var options = configurationStore.Load();
                if (options is not null)
                {
                    var claim = await apiClient.ClaimScriptRunAsync(options, stoppingToken);
                    if (claim is not null)
                    {
                        await ExecuteClaimAsync(options, claim, stoppingToken);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Remote script task processing failed.");
            }

            try
            {
                await Task.Delay(PollInterval, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    private async Task ExecuteClaimAsync(
        AgentOptions options,
        ScriptRunClaim claim,
        CancellationToken stoppingToken)
    {
        if (await apiClient.HeartbeatScriptRunAsync(options, claim, stoppingToken))
        {
            await ReportCompletionAsync(
                options,
                claim,
                new ScriptCompletionRequest(claim.ClaimToken, "cancelled", null, null),
                stoppingToken);
            return;
        }

        using var process = new Process { StartInfo = CreateStartInfo(claim) };
        try
        {
            if (!process.Start())
            {
                throw new InvalidOperationException("The script process could not be started.");
            }
        }
        catch (Win32Exception)
        {
            var message = claim.Language == "python"
                ? "The Python runtime was not found on this device."
                : "Windows PowerShell was not found on this device.";
            await ReportCompletionAsync(
                options,
                claim,
                new ScriptCompletionRequest(claim.ClaimToken, "failed", null, message),
                stoppingToken);
            return;
        }

        using var cancellationRequested = new CancellationTokenSource();
        var sequence = 0L;
        using var outputLock = new SemaphoreSlim(1, 1);
        using var heartbeatCancellation =
            CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);

        async Task PumpAsync(StreamReader reader, string stream)
        {
            var buffer = new char[OutputReadBufferChars];
            while (true)
            {
                var read = await reader.ReadAsync(buffer.AsMemory(), stoppingToken);
                if (read == 0)
                {
                    return;
                }

                var text = new string(buffer, 0, read);
                await outputLock.WaitAsync(stoppingToken);
                try
                {
                    sequence++;
                    var shouldCancel = await apiClient.ReportScriptOutputAsync(
                        options,
                        claim,
                        new ScriptOutputRequest(claim.ClaimToken, sequence, stream, text),
                        stoppingToken);
                    if (shouldCancel)
                    {
                        cancellationRequested.Cancel();
                        TryKill(process);
                    }
                }
                finally
                {
                    outputLock.Release();
                }
            }
        }

        var stdoutTask = PumpAsync(process.StandardOutput, "stdout");
        var stderrTask = PumpAsync(process.StandardError, "stderr");
        var outputTask = Task.WhenAll(stdoutTask, stderrTask);
        var heartbeatTask = HeartbeatAsync(
            options,
            claim,
            process,
            cancellationRequested,
            heartbeatCancellation.Token);
        var processTask = process.WaitForExitAsync(stoppingToken);
        var timeoutTask = Task.Delay(
            TimeSpan.FromSeconds(claim.TimeoutSeconds),
            stoppingToken);

        try
        {
            await process.StandardInput.WriteAsync(claim.Script.AsMemory(), stoppingToken);
            await process.StandardInput.FlushAsync(stoppingToken);
            process.StandardInput.Close();

            var finished = await Task.WhenAny(processTask, heartbeatTask, timeoutTask);
            if (finished == timeoutTask)
            {
                TryKill(process);
            }
            else if (finished == heartbeatTask && !stoppingToken.IsCancellationRequested)
            {
                TryKill(process);
            }

            if (!process.HasExited)
            {
                await process.WaitForExitAsync(CancellationToken.None);
            }
            await outputTask;

            var outcome = timeoutTask.IsCompletedSuccessfully
                ? "timed_out"
                : cancellationRequested.IsCancellationRequested
                    ? "cancelled"
                    : process.ExitCode == 0
                        ? "succeeded"
                        : "failed";
            var error = outcome switch
            {
                "timed_out" => $"The script exceeded its {claim.TimeoutSeconds}-second time limit.",
                "failed" => "The script exited with a non-zero status; see its captured stderr output.",
                _ => null,
            };
            await ReportCompletionAsync(
                options,
                claim,
                new ScriptCompletionRequest(
                    claim.ClaimToken,
                    outcome,
                    process.ExitCode,
                    error),
                stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            TryKill(process);
            throw;
        }
        catch (Exception exception)
        {
            TryKill(process);
            logger.LogWarning(
                exception,
                "Remote script run {RunId} stopped before its result could be reported.",
                claim.Id);
            throw;
        }
        finally
        {
            heartbeatCancellation.Cancel();
            try
            {
                await heartbeatTask;
            }
            catch (OperationCanceledException)
            {
            }
        }
    }

    private async Task HeartbeatAsync(
        AgentOptions options,
        ScriptRunClaim claim,
        Process process,
        CancellationTokenSource cancellationRequested,
        CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            await Task.Delay(HeartbeatInterval, cancellationToken);
            if (await apiClient.HeartbeatScriptRunAsync(options, claim, cancellationToken))
            {
                cancellationRequested.Cancel();
                TryKill(process);
                return;
            }
        }
    }

    private async Task ReportCompletionAsync(
        AgentOptions options,
        ScriptRunClaim claim,
        ScriptCompletionRequest completion,
        CancellationToken cancellationToken)
    {
        await apiClient.CompleteScriptRunAsync(options, claim, completion, cancellationToken);
    }

    private static ProcessStartInfo CreateStartInfo(ScriptRunClaim claim)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = claim.Language == "powershell" ? "powershell.exe" : "python.exe",
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = new UTF8Encoding(false),
            StandardErrorEncoding = new UTF8Encoding(false),
        };
        if (claim.Language == "powershell")
        {
            startInfo.ArgumentList.Add("-NoLogo");
            startInfo.ArgumentList.Add("-NoProfile");
            startInfo.ArgumentList.Add("-NonInteractive");
            startInfo.ArgumentList.Add("-ExecutionPolicy");
            startInfo.ArgumentList.Add("Bypass");
            startInfo.ArgumentList.Add("-Command");
            startInfo.ArgumentList.Add("-");
        }
        else
        {
            startInfo.ArgumentList.Add("-u");
            startInfo.ArgumentList.Add("-");
        }
        return startInfo;
    }

    private static void TryKill(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }
        catch (InvalidOperationException)
        {
        }
    }
}
