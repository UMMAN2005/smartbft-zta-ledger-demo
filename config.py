import os
import logging
from dotenv import load_dotenv

load_dotenv()

FIREFLY_BASE = os.getenv(
    "FIREFLY_BASE",
    "https://u0jx1q6wt0-u0hcububhr-firefly-os.us0-aws-ws.kaleido.io/api/v1/namespaces/uav-zta-control",
)
FIREFLY_BROADCAST = f"{FIREFLY_BASE}/messages/broadcast"
FIREFLY_MESSAGES = f"{FIREFLY_BASE}/messages"
KALEIDO_AUTH = os.getenv(
    "KALEIDO_AUTH",
    "Basic dTBuNjlmczJrajoxTU1JRWQ5Wm1meFBBZnpPd2JrNmFLdlNqZU4xdVZFZEM1MG9UbUtCYXdJ",
)

LOG_FORMAT = "%(asctime)s.%(msecs)03d [%(levelname)s] %(name)s: %(message)s"
LOG_DATEFMT = "%Y-%m-%d %H:%M:%S"


def setup_logging(level: int = logging.INFO) -> None:
    logging.basicConfig(level=level, format=LOG_FORMAT, datefmt=LOG_DATEFMT)
