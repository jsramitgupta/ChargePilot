# ChargePilot endpoint agents 0.1.10

Windows and macOS agents can now run tenant-admin-authorized PowerShell and Python tasks with captured run status and output.

## What changed

- Tenant admins and Super Admins can queue one-time tasks or schedule repeat runs for a single enrolled Windows or macOS device.
- Each run reports its status and bounded stdout/stderr output to the Scripts page. Runs can be stopped, and repeating tasks can be paused or resumed.
- Scripts are not sandboxed. Windows runs as the service account, normally LocalSystem; macOS runs as the signed-in user while the menu-bar app or CLI is active. Timeouts and stop requests terminate the process tree the agent can identify; deliberately detached child processes may continue running.

## What you need to do

Back up PostgreSQL and apply `deploy/migrations/20261229_remote_script_tasks.sql` before deploying the updated API. Deploy the matching frontend and release agents with version 0.1.10 or later. Preserve `CHARGEPILOT_ENCRYPTION_KEY`; it encrypts stored script source.

## Platforms and limitations

Remote script tasks are supported by enrolled Windows and macOS agents only. Devices need agent version 0.1.10 or later, and Python 3 or PowerShell (`pwsh`) must be installed. Script source is limited to 32 KiB, each run is limited to 10 seconds through 10 minutes, output is capped at 256 KiB, and run history is retained for 30 days. macOS requires the menu-bar app with reporting active or the CLI in a signed-in session; pausing reports also pauses script polling. Scripts do not run in a sandbox on either platform, and a deliberately detached child process may outlive the run. Review the script and its effective account permissions before scheduling.

## Related help

- [Run Scripts on a Device](/guides/run-remote-scripts)
- [Use Smart Groups and Sensors](/guides/manage-smart-groups-and-sensors)
- [Enroll a device](/guides/enroll-a-device)
