"""python -m riffle_engine [arguments]: the bundled command line, run with the local Node."""
import subprocess
import sys

from . import _command

if __name__ == "__main__":
    try:
        command = _command()
    except RuntimeError as error:
        sys.exit(str(error))
    sys.exit(subprocess.run(command + sys.argv[1:], check=False).returncode)
