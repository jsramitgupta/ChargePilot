import re

from app.models.endpoint import Endpoint

SCRIPT_AGENT_VERSION_REQUIRED = (0, 1, 10)


def endpoint_supports_remote_scripts(endpoint: Endpoint) -> bool:
    if endpoint.platform not in {"windows", "macos"} or not endpoint.enabled:
        return False
    if (
        endpoint.installation_id is None
        or endpoint.token_hash is None
        or endpoint.agent_version is None
    ):
        return False
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", endpoint.agent_version)
    if match is None:
        return False
    version = tuple(int(part) for part in match.groups())
    return version >= SCRIPT_AGENT_VERSION_REQUIRED
