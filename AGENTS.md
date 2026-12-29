# Repository agent instructions

For every development task, first read and follow the mandatory
[ChargePilot Development skill](.github/skills/chargepilot-development/SKILL.md),
then apply the relevant focused skill when the task involves frontend design,
documentation, or k3s validation.

Read [Copilot's repository-wide instructions](.github/copilot-instructions.md)
and the [project reference index](.github/instructions/README.md) before
changing code or product documentation. Then read
[CURRENT_STATE.md](.github/instructions/CURRENT_STATE.md) and the relevant
architecture, API, deployment, or frontend reference.

Use the source and live API contract as the authority for shipped behavior.
Keep proposals labeled, update directly related references when behavior
changes, and preserve tenant boundaries and server-side business rules. Do not
delete code or files based only on age or naming; verify call sites,
compatibility requirements, and tests first.

For frontend, documentation-site, or k3s work, follow the applicable workflow
under [.github/skills/](.github/skills/). `CLAUDE.md` is a concise product
summary; the project reference pack remains authoritative for implementation
details.
