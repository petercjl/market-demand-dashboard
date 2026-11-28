from hmac import compare_digest
from os import getuid
from pathlib import Path
from stat import S_ISREG
from websockify.auth_plugins import AuthenticationError


class LoginAuth:
    def __init__(self, source):
        path = Path(source)
        details = path.lstat()
        if not S_ISREG(details.st_mode) or details.st_uid != getuid() or details.st_mode & 0o077:
            raise ValueError("The verification key must be an owner-only file.")
        self.key = path.read_bytes().strip()
        if not 32 <= len(self.key) <= 128:
            raise ValueError("Invalid verification key length.")

    def authenticate(self, headers, target_host, target_port):
        received = headers.get("X-Business-Login-Key", "").encode()
        if not compare_digest(received, self.key):
            raise AuthenticationError(response_msg="Forbidden")
