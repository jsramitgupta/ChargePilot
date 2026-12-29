# ChargePilot endpoint agents 0.1.10

Version 0.1.10 adds OS-version reporting across all four agent platforms and tenant-authorized remote scripts on Windows and macOS.

## What changed

- Windows, macOS, Android, and iOS agents report a numeric OS version where available. Smart Groups can use that reported version as a matching rule; older agents cannot match OS-version criteria.
- Tenant admins and Super Admins can queue one-time PowerShell or Python tasks, or schedule repeat runs, for a single enrolled Windows or macOS device or a Smart Group.
- Script runs report status and bounded output on the Scripts page. Runs can be stopped, and repeating tasks can be paused or resumed.
- Scripts are not sandboxed. Windows runs as the service account, normally LocalSystem; macOS runs as the signed-in user while the menu-bar app or CLI is active. Timeouts and stop requests terminate the process tree the agent can identify; deliberately detached child processes may continue running.

## What you need to do

Update agents from **Set up a device** to version 0.1.10 or later to use OS-version Smart Group criteria. To run scripts, update Windows or macOS agents and ensure the server has the matching API/frontend and `deploy/migrations/20261229_remote_script_tasks.sql`; back up PostgreSQL before applying the migration. Preserve `CHARGEPILOT_ENCRYPTION_KEY`, which encrypts stored script source.

## Platforms and limitations

Windows, macOS, Android, and iOS release packages are available. Remote scripts run only on enrolled Windows and macOS agents at version 0.1.10 or later; Python 3 or PowerShell (`pwsh`) must be installed. Script source is limited to 32 KiB, each run is limited to 10 seconds through 10 minutes, output is capped at 256 KiB, and run history is retained for 30 days. macOS requires the menu-bar app with reporting active or the CLI in a signed-in session; pausing reports also pauses script polling. Scripts do not run in a sandbox, and a deliberately detached child process may outlive the run. Review the script and its effective account permissions before scheduling. Android and iOS background reporting is best-effort; physical-device validation remains outstanding. Check `agent-release-manifest.json` for each package's signing status.

## Related help

- [Run Scripts on Devices or Groups](/guides/run-remote-scripts)
- [Manage Smart Groups](/guides/manage-smart-groups-and-sensors)
- [Enroll a device](/guides/enroll-a-device)
