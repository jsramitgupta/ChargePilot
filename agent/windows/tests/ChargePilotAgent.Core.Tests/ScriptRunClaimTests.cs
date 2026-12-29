using ChargePilotAgent.Core;
using Xunit;

namespace ChargePilotAgent.Core.Tests;

public sealed class ScriptRunClaimTests
{
    [Fact]
    public void AcceptsOnlyBoundedSupportedScriptClaims()
    {
        var claim = new ScriptRunClaim(
            Guid.NewGuid(),
            new string('a', 48),
            "powershell",
            "Write-Output 'ready'",
            30,
            256 * 1024);

        claim.Validate();
    }

    [Theory]
    [InlineData("shell", "print(1)", 30, 256 * 1024)]
    [InlineData("python", "print(1)", 9, 256 * 1024)]
    [InlineData("python", "print(1)", 30, 1024)]
    public void RejectsUnsupportedScriptClaimValues(
        string language,
        string script,
        int timeoutSeconds,
        int maxOutputBytes)
    {
        var claim = new ScriptRunClaim(
            Guid.NewGuid(),
            new string('b', 48),
            language,
            script,
            timeoutSeconds,
            maxOutputBytes);

        Assert.Throws<InvalidDataException>(claim.Validate);
    }

    [Fact]
    public void RejectsScriptTextAboveTheServerLimit()
    {
        var claim = new ScriptRunClaim(
            Guid.NewGuid(),
            new string('c', 48),
            "python",
            new string('x', 32 * 1024 + 1),
            30,
            256 * 1024);

        Assert.Throws<InvalidDataException>(claim.Validate);
    }
}
