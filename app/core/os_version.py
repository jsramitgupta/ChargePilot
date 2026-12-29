import re

OS_VERSION_MAX_COMPONENTS = 8
OS_VERSION_MAX_COMPONENT = 9_999_999_999
OS_VERSION_KEY_LENGTH = OS_VERSION_MAX_COMPONENTS * 10 + OS_VERSION_MAX_COMPONENTS - 1
_OS_VERSION_PATTERN = re.compile(r"^\d+(?:\.\d+){0,7}$")


def normalize_os_version(value: str) -> str:
    normalized = value.strip()
    if not _OS_VERSION_PATTERN.fullmatch(normalized):
        raise ValueError("OS version must contain one to eight numeric components.")
    if any(int(part) > OS_VERSION_MAX_COMPONENT for part in normalized.split(".")):
        raise ValueError("OS version components are too large.")
    return normalized


def os_version_sort_key(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = normalize_os_version(value)
    components = [int(part) for part in normalized.split(".")]
    components.extend([0] * (OS_VERSION_MAX_COMPONENTS - len(components)))
    return ".".join(f"{component:010d}" for component in components)
