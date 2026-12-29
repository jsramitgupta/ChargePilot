# ChargePilot macOS telemetry agent

The native Swift menu-bar app enrolls one Mac installation with a
tenant-scoped, reusable 24-hour token and reports battery state in the
background while the user is signed in and the Mac is awake. It does not
control switches or promise reports during sleep, logout, network loss, or
when the app is stopped.

The latest installable DMG is available from ChargePilot **Set up a device**.
The source project requires an authorized checkout of the private repository.

## Requirements

- macOS 13 or later
- Swift 5.9 or later (Xcode Command Line Tools)
- a tenant-admin generated, reusable 24-hour enrollment token

New endpoints are automation-enabled by default across all platforms. The
server still requires a fresh sample, an allow-listed platform, and an enabled
tenant-matching mapping before it can issue a switch command. macOS reports
only while the app is running and the Mac is awake.

## Build and install

From the extracted project directory, create a development DMG:

```sh
./scripts/build-dmg.sh
open dist/ChargePilotAgent-0.1.10.dmg
```

The app's telemetry version and DMG filename use the version in
`agent/VERSION`; tagged CI releases use the `agents-vMAJOR.MINOR.PATCH` tag.

Drag `ChargePilotAgent.app` to **Applications** and open it. The ChargePilot
battery icon appears in the menu bar. The API origin is fixed to
`https://api-chargepilot.endusercompute.in`, and the Mac computer name is
used automatically; serial numbers are not collected. Paste the enrollment
code from ChargePilot's **Set up a device** page and select **Connect this
Mac**. The code is not saved; the per-install credential is stored in the
user's macOS Keychain.

The menu shows the installed app version and checks the latest release through
the ChargePilot API.
Select **Update to …** to download and install a newer release; the app quits
and reopens when the update finishes. Updating an app in `/Applications` may
ask for an administrator password. Install the app in **Applications** before
using its update button; the button is unavailable while running directly from
a mounted DMG. The release may be unsigned or unnotarized, and macOS security
checks remain in effect.

After enrollment, the app sends a report immediately and uses the tenant's
server-configured cadence (5 minutes to 24 hours) after each accepted report.
Tenant admins and managers set the cadence from ChargePilot's Agent setup
page; a change takes effect after the next successful response. Its menu shows
the latest accepted report and any upload errors. **Pause reports** stops
collection; **Open when I sign in** registers the app as a macOS login item.
Both are user-controlled. The app is a menu-bar process, not a system daemon.
Sleep and logout interrupt reporting, and macOS scheduling does not provide a
real-time guarantee.

While reporting is active, the app checks for the fixed shutdown request every
15 seconds and checks for script tasks every 15 seconds. The local user must
confirm a shutdown request in a macOS warning dialog; System Events then
requests OS shutdown, which may prompt applications to save work. Script tasks
run as the signed-in user, without a sandbox, and require the menu-bar app or
CLI agent to remain active. The menu-bar app must be reporting; **Pause
reports** also stops script polling. Python 3 or PowerShell (`pwsh`) must be
available on `PATH`; output is uploaded while the script runs and capped by
the server.
Timeouts and stop requests terminate the process tree the agent can identify;
a script that deliberately detaches child processes may leave them running.

The development DMG is universal for Apple Silicon and Intel and may be
unsigned. Tagged release DMGs are Developer ID-signed and notarized when the
complete macOS signing and notarization secret group is configured. Without
that group, the DMG is published unsigned and unnotarized; a partially
configured group fails the release job. Check the release notes and
`agent-release-manifest.json` for its status.

While enrolled, select **Deregister this Mac** from the menu-bar app and
confirm. This revokes the per-install credential and returns the app to its
enrollment form so the Mac can reconnect with a new token without
reinstallation.

## Command-line checks

The app bundle includes the same CLI for local diagnostics:

```sh
/Applications/ChargePilotAgent.app/Contents/MacOS/ChargePilotAgent check
```

This reads battery state without enrolling or contacting the server. The
`enroll` and `run` CLI commands remain available for foreground use. Use
`ChargePilotAgent --help` for their syntax.

The **Build endpoint agent artifacts** GitHub Actions workflow also builds the
DMG. Agent-source pushes and pull requests upload development artifacts for
90 days. An `agents-v*` tag publishes each platform build whether or not its
signing secrets are configured. See the platform-agent release-signing
instructions for the required GitHub secrets.

The enrollment command accepts no server or label options and prompts for the
token without echoing it. Do not put credentials in shell history, source
control, or environment files. Never reuse the tenant-wide Windows agent token
in this app.

## Data and privacy

The agent sends the chosen computer-name label, battery percentage, charging
and AC state, observation timestamp, platform, installation ID, device class, numeric OS
version, and agent version. It also reports whole-Mac CPU utilization from
Mach user/system/idle/nice counters, used/total memory, and system-volume usage
when available. CPU is sampled for 100 milliseconds only when a report is
sent; it is not the ChargePilot process's CPU usage. GPU utilization is
currently unavailable on macOS. These optional resource samples are retained
by the server for 30 days and do not affect automation. It does not send a
serial number, hardware UUID, or IP address.
If Apple does not provide a usable battery reading, no sample is sent.

## Stop or revoke

Pause reports or quit the app from its menu. A tenant administrator or manager
can revoke the installation credential from the Endpoints page; revocation
prevents further telemetry requests using that credential.
