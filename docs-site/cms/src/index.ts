import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Core } from "@strapi/strapi";

const guideUid = "api::guide.guide" as const;

type GuideInput = {
  title: string;
  slug: string;
  summary: string;
  audience: "all" | "tenant_admin" | "user";
  section: string;
  sortOrder: number;
  readingMinutes: number;
  body: string;
};

const starterGuides: GuideInput[] = [
  {
    title: "Getting started with ChargePilot",
    slug: "getting-started",
    summary:
      "Sign in, understand your workspace, and find the first place to set up your devices.",
    audience: "all",
    section: "Your account",
    sortOrder: 10,
    readingMinutes: 4,
    body: `## What ChargePilot does

ChargePilot collects battery reports from enrolled computers and mobile devices. Tenant administrators can connect switches, make endpoint-to-switch mappings, and review automation activity. The server evaluates the battery rules; the dashboard does not make switching decisions.

## Sign in and find your workspace

Open the ChargePilot address provided by your organization and sign in with your account. The left navigation takes you to endpoints, switches, mappings, events, agent setup, and account administration. The pages you can use depend on your role.

If you are joining for the first time, follow the one-time setup link sent by your administrator. For a new tenant, use the registration flow and verify your email before signing in.

## Choose your next task

- **Users:** ask your tenant administrator for an enrollment token, then follow [Enroll a device](/guides/enroll-a-device).
- **Tenant administrators and managers:** begin with [Invite people](/guides/invite-people), then enroll the devices you manage.
- **Switch administrators:** read [Connect a switch](/guides/connect-a-switch) before creating a battery mapping.

## Keep credentials private

Never paste enrollment tokens, connector credentials, switch local keys, or passwords into a support message. ChargePilot does not need your device serial number for enrollment.`,
  },
  {
    title: "People, roles, and workspaces",
    slug: "people-roles-and-workspaces",
    summary:
      "See what tenant administrators, managers, users, and Super Admins can do.",
    audience: "all",
    section: "Your account",
    sortOrder: 20,
    readingMinutes: 3,
    body: `## Tenant administrator

A tenant administrator manages people and devices in one workspace. They can invite people, issue device enrollment tokens, configure switches and mappings, and review the tenant's activity.

## Manager

A manager can help administer the tenant's devices and users. The pages available to a manager are scoped to that tenant; managers do not gain access to another tenant's devices.

## User

A user can sign in and work with the ChargePilot pages enabled for their account. Ask a tenant administrator when you need an invitation, enrollment token, or a change to the workspace's device setup.

## Super Admin

The Super Admin manages tenants across the installation. This role is intended for the ChargePilot service operator, not for ordinary tenant use.

## Workspace boundaries

People, endpoints, switches, and mappings are scoped to their tenant. If a switch or endpoint is missing, check that you are in the right workspace and ask its administrator to confirm the assignment.`,
  },
  {
    title: "Customize workspace branding",
    slug: "customize-workspace-branding",
    summary:
      "Set and preview the primary action and text colors used in your workspace's light mode.",
    audience: "tenant_admin",
    section: "Your account",
    sortOrder: 25,
    readingMinutes: 3,
    body: `## Who can change branding

    Tenant administrators can change the branding for their own workspace. Super
    Admins can choose a workspace and manage its branding. Managers and standard
    users cannot change these settings.

## Set light-mode colors

1. Open **Branding** in the **Workspace** section of the navigation.
2. If you are a Super Admin, choose the **Workspace** you want to update.
3. Set the **Primary action color** and **Text color** with the color picker
   or enter a six-digit hex value such as \`#173f39\`.
4. Review the **Preview** section to see how the colors appear on a light
   workspace surface.
5. Choose colors that meet the displayed 4.5:1 contrast requirement. You
   cannot save until both values meet it.
6. Select **Save light-mode colors**.

The primary action color is used with white button text. The text color must
remain readable on white and light page surfaces. Dark mode and status colors
are unchanged.

To return to ChargePilot's shared colors, select **Use ChargePilot defaults**.
The change applies to the workspace the next time its users load the console.`,
  },
  {
title: "Configure email delivery",
slug: "configure-email-delivery",
summary:
  "Manage the SMTP server used for verification messages, invitations, and support requests.",
audience: "tenant_admin",
section: "Your account",
sortOrder: 27,
readingMinutes: 4,
body: `## Who can manage email delivery

Tenant administrators can set an SMTP override for their own workspace.
Super Admins can configure the global SMTP settings used by tenants without an
override. Managers and standard users cannot change these settings.

## Configure a workspace mail server

1. Open **Email delivery** in the **Advanced settings** section of the
   ChargePilot console.
2. Enter the **SMTP host**, **Port**, and **SMTP username** provided by your
   email provider.
3. Enter the SMTP password. A saved password is never shown again; leave this
   field blank when updating settings to keep the current password.
4. Enter the **Sender email** and **Sender name** that your provider allows.
5. Choose **Connection security** to match the provider's instructions.
6. Select **Save SMTP settings**.
7. Select **Send test to my account** to verify delivery. The test goes only
   to your verified ChargePilot account email.

Saved passwords are encrypted using the application's existing encryption
key. Never share them in a support request or change that key after saving.

## Set the support inbox (Super Admin only)

The support inbox is separate from the SMTP server. Support form messages from
all workspaces go to this address.

1. Open **Advanced settings** and select **Email delivery**.
2. Under **Support inbox**, enter the address that should receive support
   requests.
3. Select **Save support inbox**.

The saved address overrides the deployment-provided
\`CHARGEPILOT_SUPPORT_RECIPIENT\`. Select **Restore deployment default** to
remove the saved address and use the deployment value again. People using the
support form cannot choose the recipient.

## Understand which server sends mail

For workspace mail, ChargePilot uses this order: the workspace SMTP override,
the Super Admin's global SMTP settings, then SMTP settings supplied by the
service deployment. The page shows which source is active. Workspace admins
can see whether a fallback is active but cannot view global server details.

New tenant registration happens before a workspace admin can configure an
override, so the service must have global or deployment SMTP configured.
Support messages still go to the support inbox configured by the service
operator; changing the SMTP server does not change that destination. A Super
Admin can change the support inbox separately in **Advanced settings**.

## Remove a workspace override

Select **Remove saved settings** to remove only this workspace's SMTP
configuration. Mail delivery then falls back to the global or deployment
configuration. Contact the service operator if email delivery remains
unavailable.`,
  },
  {
    title: "Configure sign-up protection",
    slug: "configure-sign-up-protection",
    summary:
      "Manage the Cloudflare Turnstile keys that protect public account registration.",
    audience: "all",
    section: "Your account",
    sortOrder: 28,
    readingMinutes: 3,
    body: `## Who can manage sign-up protection

Only a Super Admin can configure the Cloudflare Turnstile keys used by public
account registration and verification-link requests. The keys are global to
the ChargePilot installation.

## Save the Turnstile keys

1. In the console, open **Advanced settings** and select **Sign-up protection**.
2. Enter the **Site key** and matching **Secret key** from a Turnstile widget
   configured for the ChargePilot frontend hostname.
3. Select **Save keys**. A complete key pair is required before public
   registration is enabled.

The site key is public. The secret key is encrypted with ChargePilot's existing
encryption key and is never displayed again. If you change the site key, enter
its matching secret key too. The API verifies challenges against the configured
frontend hostname and the registration action; the settings page does not
change that hostname or bypass server verification.

## Environment fallback

ChargePilot uses a saved key pair first, then the deployment environment
fallback. Select **Remove saved keys** to restore that fallback. If neither
source provides both keys, public registration remains disabled. Preserve the
application encryption key because it protects saved secrets.`,
  },
  {
    title: "Invite people to your tenant",
    slug: "invite-people",
    summary:
      "Send a secure account invitation and choose the right role for a teammate.",
    audience: "tenant_admin",
    section: "Your account",
    sortOrder: 30,
    readingMinutes: 3,
    body: `## Send an invitation

1. Open **People & invites**.
2. Under **Invite someone**, enter the teammate's username and email address.
3. Choose the **Access level** they need, then select **Send invitation**. The
   invitation is sent for your workspace.

ChargePilot emails a single-use setup link. The invited person chooses a
password from the link. It expires after seven days and cannot be used twice.
Sending a replacement for the same username or email invalidates the earlier
invitation.

## Choose the least access needed

Use a tenant administrator role for someone who will manage workspace membership and setup. Use a manager role for delegated day-to-day administration. Use the standard user role for people who only need the product's user workflows.

## Review or revoke an invitation

The invitation list shows its status and expiry, not the one-time setup code. Revoke an unused invitation if it was sent to the wrong address, then send a new invitation to the correct person.

If the email does not arrive, verify the address and ask the service operator to check email delivery. Do not send passwords or setup links through a shared chat.`,
  },
  {
    title: "Enroll a device",
    slug: "enroll-a-device",
    summary:
      "Create an enrollment token and set up a Windows, macOS, Android, or iOS agent.",
    audience: "all",
    section: "Devices",
    sortOrder: 40,
    readingMinutes: 5,
    body: `## Create an enrollment token

Tenant administrators and managers open **Set up a device**, choose the workspace, and create an enrollment token. A token is valid for 24 hours, can enroll more than one device, and can be used by the supported platforms. Each administrator can have up to five active tokens at a time.

Reveal a token only when you are ready to use it. Share it through a trusted private channel. Revoke it after enrollment if it is no longer needed. Revoking an enrollment token stops new enrollments; use endpoint credential revocation to disconnect a device that is already enrolled.

## Install the agent

Download the current installer from **Set up a device** and follow the platform-specific instructions there:

- **Windows:** run the setup program as an administrator. Enter the enrollment token in its setup window and choose **Save and start service**. The service reports when no user is signed in.
- **macOS:** open the ChargePilot menu-bar app, enter the enrollment token, and allow it to report while the app is running. Reporting pauses while the Mac sleeps.
- **Android:** install the provided APK and enter the enrollment token in the app. Android background work is best-effort; WorkManager cannot run more often than every 15 minutes.
- **iOS:** install the provided IPA where its signing profile permits, then enroll in the app. Shortcuts automations can report on battery and charger events, but iOS may delay or skip them.

The agent uses a device label rather than a hardware serial number. It stores its per-install credential using the platform's protected storage.

## Change or remove an enrollment

Use the agent's own deregister action before handing a device to another person. Administrators can also revoke an endpoint credential from ChargePilot. A revoked device must be enrolled again to report.

If the setup page says a release is unsigned or unnotarized, verify it through
your organization's approved channel before allowing installation. Do not
ignore a platform warning unless your administrator confirms that the release
and installation path are expected.`,
  },
  {
    title: "Review endpoints and reports",
    slug: "review-endpoints",
    summary:
      "Find a reporting device, check its freshness, and understand its battery history.",
    audience: "all",
    section: "Devices",
    sortOrder: 50,
    readingMinutes: 4,
    body: `## Find an endpoint

Open **Endpoints** to search by device label, filter by platform or online state, and move through the endpoint list. The list is sorted by the latest report. An administrator can change the display label without changing the name reported by the agent.

## Read the endpoint details

Select a device label to open its details. The page shows the latest report time, battery level, configured report cadence, automation eligibility, assigned mappings, and recent battery and system-resource readings.

Unsupported CPU, memory, disk, or GPU readings are shown as unavailable. They are not treated as zero. Mobile reporting and operating-system background scheduling can be delayed, so check the report timestamp before assuming a device is disconnected.

## Online status and automation

Online status depends on the workspace's configured reporting cadence. Automation has a separate freshness limit and remains server-controlled. A device can be visible while its latest report is too old to trigger a switch action.

If a device is missing, confirm that it is enrolled in the correct workspace and that the agent can reach the configured ChargePilot API address.`,
  },
  {
    title: "Use a private connector image",
    slug: "private-connector-image-access",
    summary:
      "Get read-only Docker Hub access and authenticate before pulling a private site connector image.",
    audience: "tenant_admin",
    section: "Devices",
    sortOrder: 50,
    readingMinutes: 3,
    body: `## Get access before installing

If your ChargePilot operator has made the site connector image private, ask them to grant your Docker Hub account read access to the connector repository. Use an account authorized by the repository owner. Do not ask for or reuse the CI image-publishing token.

## Sign in on the connector host

On the trusted computer that will run the connector, run \`docker login\` and sign in with your authorized Docker Hub account. Use your Docker Hub access token when prompted for a password. Docker uses this sign-in for image pulls; it is separate from the one-time ChargePilot enrollment code.

Do not put the Docker Hub token in the Compose file, an enrollment code, or a support message. Keep the connector host and its Docker credential store accessible only to trusted operators. Sign in again before a later pull if you have logged out or removed the stored Docker credentials.

## Pull and start the connector

1. In **Site connectors**, create a one-time enrollment code and save the displayed Compose file on the connector host.
2. Run \`docker compose pull\` to fetch the private image, then start the service using the enrollment instructions on the page.
3. Keep the Docker-managed \`connector-data\` volume when updating the image; it stores the enrolled connector credential.

If the connector image is public in your installation, no Docker Hub sign-in is needed. For switch discovery and network requirements, follow [Connect a switch](/guides/connect-a-switch).`,
  },
  {
    title: "Connect a switch",
    slug: "connect-a-switch",
    summary:
      "Choose a site connector, discover a Tuya device, and add it to your workspace.",
    audience: "tenant_admin",
    section: "Devices",
    sortOrder: 60,
    readingMinutes: 5,
    body: `## Prepare the local network

Install a ChargePilot site connector on a computer that can reach the Tuya devices on their local network. In **Site connectors**, create a one-time enrollment code and follow the displayed Docker Compose instructions. The code is shown once and expires after 15 minutes. The connector makes outbound HTTPS requests to ChargePilot and performs discovery and control on its own LAN.

Wait until the connector appears online before using it for a scan. Each switch is assigned to one connector in its tenant.

## Add a device

1. Open **Switches** and find **Scan a switch network**.
2. Under **Scan location**, select the ChargePilot server network or the online site connector for that LAN.
3. Choose **Scan local network**. Use a result when one is found, or choose **Add switch manually**.
4. Confirm the device identity, local access details, protocol, and any available channels before saving.

SmartLife/Tuya pairing can retrieve a local key to match with a device. The pairing result does not establish the device's identity or network address. Use the LAN discovery result or explicit manual entry for the device ID, IP address, and protocol details.

## Protect local keys

Local keys allow access to devices on the LAN. ChargePilot encrypts stored keys, but they should still be handled as credentials. Never put them in a ticket, screenshot, or source-controlled file.

## Connector status

If a connector is offline, switches routed through it cannot receive new commands. Restore its network connection and confirm it is enrolled in the intended tenant. Do not install a second connector on the same device route unless the workspace administrator has reviewed the assignment.`,
  },
  {
    title: "Create a battery mapping",
    slug: "create-a-battery-mapping",
    summary:
      "Link an endpoint to a switch, choose its battery use case, and set the relevant thresholds.",
    audience: "tenant_admin",
    section: "Automation",
    sortOrder: 70,
    readingMinutes: 4,
    body: `## Before you start

The endpoint and switch must belong to the same tenant. Make sure the endpoint is reporting and the switch has an online site connector. Automation rules are evaluated by the ChargePilot server, not by the browser or the endpoint agent.

## Create the mapping

1. Open **Mappings** and choose **Create mapping**.
2. Select the endpoint.
3. Select the switch and, when needed, a channel.
4. Choose what should happen: **Cycle switch power with battery levels**, **Only turn off the smart switch**, or, for an enrolled Windows or macOS endpoint, **Turn off the switch and the Windows or macOS device**.
5. Set the thresholds shown for that use case. Battery cycling uses turn-on and turn-off thresholds; switch-off use cases use the turn-off threshold.
6. If needed, open **More options** for automatic turn-on, a separate charging cutoff, the minimum time between changes, or to pause the mapping.
7. Save the mapping explicitly.

Moving through the setup steps does not save a mapping. Use the final save action to create it.

## Request endpoint shutdown

The shutdown use case is available only for an enrolled, tenant-assigned Windows or macOS endpoint. ChargePilot requests endpoint shutdown only after the mapped switch has successfully turned off. The server sends a fixed shutdown request, not an arbitrary command.

Windows shows a 60-second countdown that a local user can cancel with \`shutdown /a\`. On macOS, the running menu-bar agent asks for confirmation and macOS may request permission to use System Events. The Mac must be awake and the agent running to receive the request. An agent acknowledgement means the request was handled; it does not prove that the operating system completed shutdown.

## Understand hysteresis

The default turn-on threshold is 79%, the default turn-off threshold is 99%, and the default minimum state-change interval is 300 seconds. Use thresholds suited to the device and its purpose.

- When the switch is off and battery is at or below the turn-on threshold, the server may request **On**.
- When the switch is on and battery is at or above the turn-off threshold, the server may request **Off**.
- If the minimum interval has not elapsed, no state change is requested.
- Turn-on can be disabled independently when you only want an automatic turn-off.

The server also requires a fresh report, an enabled endpoint, an allowed platform, and an enabled mapping in the same tenant. These checks cannot be overridden from the UI.
The switch-off-only and shutdown use cases always keep automatic switch turn-on disabled.

## Charging-completion cutoff

An optional charging cutoff can request a turn-off at its selected battery threshold while telemetry says the endpoint is charging. It uses the \`charging\` state, not the separate AC-connected indicator, and does not replace the regular turn-off threshold.

## Review the result

Open **Events** to see the requested state and the connector outcome. A command can be delayed while the connector is offline. Review the endpoint report time, connector status, switch assignment, and event reason before changing thresholds.`,
  },
  {
    title: "Understand events and switch readings",
    slug: "understand-events",
    summary:
      "Read automation outcomes and know when power or energy measurements are fresh.",
    audience: "all",
    section: "Automation",
    sortOrder: 80,
    readingMinutes: 3,
    body: `## Read an automation event

Open **Events** to review the reason for a state change, the previous and requested state, and the connector result. A request is not the same as a confirmed switch state: check the reported result and current device state.

The connector must be online and assigned to the switch. If delivery is delayed, restore the connector connection and review the latest event before making another rule change.

## Power and energy

When a compatible device reports metering data, its switch page can show power and energy readings. Power older than five minutes is not presented as live. Energy reflects readings observed by ChargePilot and may be partial for the current month, especially for cumulative counters first seen after the month began.

An unavailable or unsupported reading is not zero. The guided **Find readings** action needs a recent site connector version; follow the version requirement displayed in ChargePilot.`,
  },
  {
    title: "Manage Smart Groups",
    slug: "manage-smart-groups-and-sensors",
    summary:
      "Build device audiences from reported characteristics and fresh Sensor Script values.",
    audience: "tenant_admin",
    section: "Devices",
    sortOrder: 85,
    readingMinutes: 4,
    body: `## Before you start

Enroll devices in the workspace. Tenant administrators and managers can create and edit Smart Groups; other workspace users can review them. Group membership is based on the latest reported device details. Offline devices remain group members, but they cannot claim a script run until they report again.

Smart Groups define a dynamic audience; they do not execute code. They can use existing Sensor Script values as rules. Only tenant administrators and Super Admins can create or manage Sensor Scripts on **Sensor Scripts** and script tasks on **Scripts**. Both run only on eligible Windows or macOS devices, even when a group also contains Android or iOS devices.

## Create a Smart Group

1. Open **Smart Groups**.
2. Under **Define a device group**, enter a **Group name** and choose at least one **Operating system**.
3. Optionally choose one or more **Device type** values. If none are selected, any type can match.
4. To filter by **OS version**, choose **Is**, **At least**, or **At most**, then enter a numeric version such as \`10.0.26100\` or \`15.6.1\`. The rule only matches devices whose agent has reported an OS version.
5. Optionally set **Device name contains**, a battery range, and **Power state**. To use reported attributes, add up to ten **Sensor values** filters. Select a Sensor Script, comparison, and value; a device must match every rule you set.
6. Expand **Include or exclude specific devices** to restrict the group to selected devices or exclude devices that otherwise match.
7. Review the live device preview. It shows matching and online devices, missing OS-version reports, devices missing fresh sensor values, and how many devices can run scripts.
8. Select **Create group**.

Only enabled, enrolled devices in the workspace can match. Membership updates as new telemetry arrives; it is not restricted to devices that reported recently. Platform and device-type selections are alternatives within their category; criteria across different categories combine. Sensor filters require a recent successful result: twice the interval for a repeating Sensor Script or 24 hours for a one-time Sensor Script. Missing or stale values do not match.

## Use Sensor Script values

1. Ask a tenant administrator or Super Admin to create the Sensor Script on the **Sensor Scripts** page.
2. Add its value as a rule under **Sensor values**. Each Sensor Script can be used once in a group's criteria.
3. Choose a comparison supported by its value type: text supports **Is** or **Contains**; whole numbers support equality and ordering; true/false supports equality; date and time supports equality, **Before**, or **After**.
4. Review the preview. Devices missing a fresh value are excluded until the Sensor Script reports successfully again.

## Use a group for scripts

1. Open **Scripts** as a tenant administrator or Super Admin.
2. Choose a **Workspace** if prompted, then enter a **Task name**.
3. Under **Target**, choose **Smart Group** and select the group. Review the number of eligible devices.
4. Choose **PowerShell** or **Python 3**, set a time limit, and enter the script.
5. Choose **Run once now** or **Repeat**, then confirm that you authorize the script to run with the agents' permissions.
6. Select **Create and queue task**.

A one-time task queues a run for each eligible group member at that time. Repeating tasks are available every 15 minutes to 7 days and re-evaluate the group on each interval. Group fan-out is limited to 500 eligible devices; narrow the group if more match. A queued run is checked against current group membership before an agent can claim it. See [Run Scripts on a Device](/guides/run-remote-scripts) for execution permissions, output limits, and availability.

## Change or remove a group

Select **Edit** to change the name or rules, then **Save changes**. To delete a group, first delete its script tasks and Sensor Scripts that target it, then select **Delete** and confirm **Delete group**. Sensor values belong to their Sensor Script and remain until that script or its endpoint is deleted.`,
  },
  {
    title: "Create and review Sensor Scripts",
    slug: "manage-sensor-scripts",
    summary:
      "Collect typed device attributes once or on a repeating schedule and use fresh values in Smart Groups.",
    audience: "tenant_admin",
    section: "Devices",
    sortOrder: 86,
    readingMinutes: 4,
    body: `## Before you start

Only tenant administrators and Super Admins can create, run, inspect, pause, or delete Sensor Scripts. The target must be an enabled, enrolled Windows or macOS endpoint with ChargePilot agent version 0.1.10 or later, or a Smart Group with no more than 500 eligible devices. The agent must be online to claim queued work. Python 3 or PowerShell (\`pwsh\`) must be available on the device.

Sensor Scripts are not sandboxed. Windows runs them as the ChargePilot service account, normally LocalSystem. macOS runs them as the signed-in user while the menu-bar app is open and reporting is active, or while the CLI is running. Review the script and its permissions; use read-only operations and do not print secrets.

## Create a Sensor Script

1. Open **Sensor Scripts**.
2. Enter a **Sensor name**, a lowercase **Sensor key** unique within the workspace, and an optional description.
3. Choose a **Value type**: text, whole number, true or false, or date and time.
4. Under **Target**, choose **One device** or **Smart Group**. Groups can include any platform, but only eligible Windows or macOS devices run the collection.
5. Choose **PowerShell** or **Python 3**, set a **Time limit**, and write the script. A successful run must print exactly one non-empty value to standard output. Text is limited to 512 characters; integers must fit a signed 64-bit value; booleans must be \`true\` or \`false\`; date-times must be ISO-8601.
6. Under **Schedule**, choose **Run once now** or **Repeat**. Repeats are available every 15 minutes to 7 days. The first run is queued immediately; repeating Smart Group targets are reevaluated each interval.
7. Confirm that you reviewed the code and authorize it to run with the selected agent's permissions.
8. Select **Create and queue Sensor Script**.

## Review a collection

Select a Sensor Script to see its recent per-device run status and captured output. Select **Run now** to queue another collection, **Pause** or **Resume** to manage a repeating schedule, or **Stop run** to request cancellation. A device receives a stop request when it next checks in.

Open **Endpoints**, select a device, and review **Sensor values** for its latest typed value, last run, and freshness. A failed or malformed run updates the run status but does not replace the last successful value. Run and output history is retained for 30 days; the latest successful value remains until the Sensor Script or endpoint is deleted.

## Use values in Smart Groups

Open **Smart Groups** and add one or more **Sensor values** filters. Each Sensor Script key may appear once per group. Text supports equality or contains; whole numbers support equality and ordering; true/false supports equality; date-times support equality, before, or after. Other group rules combine with these filters. A value is fresh for twice the repeat interval or 24 hours after a one-time run. Missing or stale values do not match; use the preview's missing-value count to identify devices that need a successful collection.`,
  },
  {
    title: "Run Scripts on Devices or Groups",
    slug: "run-remote-scripts",
    summary:
      "Schedule an authorized PowerShell or Python task for one device or a Smart Group.",
    audience: "tenant_admin",
    section: "Devices",
    sortOrder: 87,
    readingMinutes: 4,
    body: `## Before you start

Only tenant administrators and Super Admins can create, run, inspect, or remove script tasks. The target must be an enabled, enrolled Windows or macOS device with ChargePilot agent version 0.1.10 or later. The device must be online to claim queued work; an unclaimed run expires after 24 hours. Python 3 or PowerShell (\`pwsh\`) must be available on the device.

Scripts are not sandboxed. Windows runs them as the ChargePilot service account, normally LocalSystem with machine-wide access. macOS runs them as the signed-in user while the menu-bar app is open and reporting is active, or while the CLI is running. Review the code and its permissions before scheduling. Do not include secrets in scripts or output. Timeouts and stop requests terminate the process tree the agent can identify; deliberately detached child processes may continue running. Choose a 30-second, 1-minute, 5-minute, or 10-minute limit; the server enforces a 10-second to 10-minute range. Output is capped at 256 KiB, and run history is retained for 30 days.

## Create and queue a task

1. Open **Scripts**.
2. For a Super Admin, choose the **Workspace**.
3. Enter a **Task name**. Under **Target**, choose **One device** or **Smart Group**. A group may contain any platform, but only enabled, enrolled Windows or macOS devices with ChargePilot agent version 0.1.10 or later can run scripts.
4. Choose **PowerShell** or **Python 3**, then select a **Time limit**.
5. Add the script. Script text can be up to 32 KiB.
6. Under **Schedule**, choose **Run once now** or **Repeat**. Repeating schedules are available from every 15 minutes to every 7 days. The first run is queued immediately. Group targets fan out to their current eligible members, with a 500-device limit; repeating group tasks re-evaluate membership at each interval.
7. Select the confirmation that you reviewed the code and authorize it to run with the agent's permissions.
8. Select **Create and queue task**.

## Follow a run and manage schedules

1. Find the task under **Script tasks** and select it to open **Runs**.
2. Select a run to see its status, exit code, and captured output. New output appears as the device reports it.
3. Select **Stop run** to request cancellation of an active run. The device checks for the request while the script runs; a device that is offline cannot receive it immediately. The agent terminates the process tree it can identify, but a script that deliberately detaches child processes may leave them running.
4. Select **Run now** to queue another run when none is already queued or active.
5. For a repeating task, select **Pause** or **Resume** to manage its schedule.
6. Select **Delete**, then **Delete task**, to remove the task and its run history. An active run must be stopped before the task can be deleted.

## Availability and limits

Windows scripts run as a service and can run without a signed-in user. The macOS menu-bar app must remain open with reporting active, or the CLI must remain running in a signed-in session; macOS does not run these tasks as a system daemon. Pausing reports in the menu-bar app also pauses script polling. Offline devices may miss a schedule or queued run. Smart Groups only define dynamic target audiences; they do not execute code themselves.`,
  },
  {
    title: "Troubleshoot reporting and control",
    slug: "troubleshoot-reporting-and-control",
    summary:
      "Check the report, mapping, connector, and device in the order that narrows down a problem.",
    audience: "all",
    section: "Troubleshooting",
    sortOrder: 90,
    readingMinutes: 4,
    body: `## An endpoint is offline

1. Open **Endpoints** and check the last successful report time.
2. Confirm that the device is connected to the network and the agent is running.
3. Check that the agent uses the correct ChargePilot API address.
4. For a mobile device, allow for background scheduling delays and open the app to request a fresh report.
5. Ask an administrator to verify that the endpoint is enrolled in the correct workspace.

## A switch did not change state

1. Confirm the endpoint has a fresh battery report and automation is enabled.
2. Check the endpoint's mapping, threshold, current switch state, and minimum state-change interval.
3. Confirm the endpoint and switch belong to the same tenant.
4. Check that the connector assigned to the switch is online.
5. Open **Events** and read the recorded reason and connector outcome.

## A switch cannot be discovered

Confirm the connector host and switch are on a network that allows local discovery. Check the connector's online status and use the discovered device details or explicit manual entry. SmartLife pairing supplies a key for matching; it does not provide the LAN address.

## Contact support

Sign in and choose **Support** to send a message to your configured support team. Include the affected device label, the time of the issue, and a relevant event ID if available. Do not include passwords, enrollment tokens, local keys, or connector credentials.`,
  },
];

export default {
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    const existingEntries = await strapi.documents(guideUid).findMany({
      status: "draft",
      fields: ["documentId", "slug", "body"],
    });
    const existingBySlug = new Map<
      string,
      { documentId: string; slug: string; body?: string | null }
    >();
    for (const entry of existingEntries) {
      if (!entry.slug || !entry.documentId) {
        throw new Error("A stored ChargePilot guide has no document ID or slug.");
      }
      existingBySlug.set(entry.slug, {
        documentId: entry.documentId,
        slug: entry.slug,
        body: entry.body,
      });
    }

    for (const guide of starterGuides) {
      if (!existingBySlug.has(guide.slug)) {
        await strapi.documents(guideUid).create({
          data: guide,
          status: "published",
        });
      }
    }

    await syncReleaseNotes(strapi, existingBySlug);
  },
};

async function syncReleaseNotes(
  strapi: Core.Strapi,
  existingBySlug: Map<
    string,
    { documentId: string; slug: string; body?: string | null }
  >,
) {
  const releaseDirectory = path.join(process.cwd(), "release-notes");
  let filenames: string[];
  try {
    filenames = await readdir(releaseDirectory);
  } catch (error) {
    if (isMissingDirectory(error)) {
      return;
    }
    throw error;
  }

  for (const filename of filenames.sort()) {
    if (!/^agents-v\d+\.\d+\.\d+\.md$/.test(filename)) {
      continue;
    }

    const body = (await readFile(path.join(releaseDirectory, filename), "utf8"))
      .trim();
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const summary = body
      .split(/\r?\n/)
      .find((line) => line.trim() && !line.startsWith("#"))?.trim();
    if (!title || !summary) {
      throw new Error(
        `Release note ${filename} must contain a title and summary.`,
      );
    }

    const slug = filename.slice(0, -".md".length);
    const [major, minor, patch] = slug
      .replace(/^agents-v/, "")
      .split(".")
      .map(Number);
    const guide: GuideInput = {
      title,
      slug,
      summary,
      audience: "all",
      section: "Release notes",
      sortOrder: -(major * 1_000_000 + minor * 1_000 + patch),
      readingMinutes: Math.max(1, Math.ceil(body.split(/\s+/).length / 220)),
      body,
    };
    const existing = existingBySlug.get(slug);
    if (existing) {
      if (existing.body !== body) {
        await strapi.documents(guideUid).update({
          documentId: existing.documentId,
          data: guide,
          status: "published",
        });
      }
      continue;
    }
    await strapi.documents(guideUid).create({
      data: guide,
      status: "published",
    });
  }
}

function isMissingDirectory(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
