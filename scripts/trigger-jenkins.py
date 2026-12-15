#!/usr/bin/env python3

import base64
import json
import os
import ssl
import sys
import time
import urllib.parse
import urllib.request
import urllib.error

def required(name):
    value = os.getenv(name, "").strip()
    if not value:
        sys.exit(f"Missing required environment variable: {name}")
    return value


JENKINS_URL = required("JENKINS_URL").rstrip("/")
JENKINS_USER = required("JENKINS_USER")
JENKINS_TOKEN = required("JENKINS_TOKEN")
JENKINS_JOB = required("JENKINS_JOB")

url_parts = urllib.parse.urlsplit(JENKINS_URL)
if (url_parts.scheme not in ("http", "https") or not url_parts.hostname
        or url_parts.username or url_parts.password or url_parts.query
        or url_parts.fragment):
    sys.exit("JENKINS_URL must be an HTTP or HTTPS base URL without credentials, query, or fragment")

DRY_RUN = os.getenv("JENKINS_DRY_RUN", "true").lower()
if DRY_RUN not in ("true", "false"):
    sys.exit("JENKINS_DRY_RUN must be true or false")

try:
    parameters = json.loads(os.getenv("JENKINS_PARAMETERS", "{}"))
except json.JSONDecodeError:
    sys.exit("JENKINS_PARAMETERS must be a JSON object")
if not isinstance(parameters, dict) or any(
    not isinstance(value, (str, int, float, bool)) for value in parameters.values()
):
    sys.exit("JENKINS_PARAMETERS must be a JSON object with scalar values")

# Preserve the existing Portainer job contract; other jobs can provide their
# own parameters with JENKINS_PARAMETERS and omit the stack ID.
stack_id = os.getenv("PORTAINER_STACK_ID", "").strip()
if stack_id:
    if not stack_id.isascii() or not stack_id.isdigit() or int(stack_id) < 1:
        sys.exit("PORTAINER_STACK_ID must be a positive integer")
    parameters.setdefault("APPLICATION_ID", stack_id)
elif not parameters:
    sys.exit("Set PORTAINER_STACK_ID or JENKINS_PARAMETERS for the deployment job")
parameters.setdefault("DRY_RUN", DRY_RUN)

# Validate configuration without issuing any requests, including build triggers.
if sys.argv[1:] == ["--check"]:
    print("Jenkins deployment configuration is valid")
    sys.exit(0)
if sys.argv[1:]:
    sys.exit("Usage: trigger-jenkins.py [--check]")

if url_parts.scheme == "http":
    print("Using HTTP: Jenkins credentials will be sent without encryption", file=sys.stderr)

credentials = base64.b64encode(
    f"{JENKINS_USER}:{JENKINS_TOKEN}".encode()
).decode()

headers = {
    "Authorization": f"Basic {credentials}",
    "Accept": "application/json"
}

ssl_context = ssl.create_default_context(
    cafile=os.getenv("JENKINS_CA_CERT") or None
)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(
    urllib.request.HTTPSHandler(context=ssl_context),
    NoRedirect()
)


def request(path, data=None):

    url = f"{JENKINS_URL}/{path.lstrip('/')}"

    req = urllib.request.Request(
        url,
        headers=headers,
        data=data
    )

    try:
        return opener.open(req, timeout=30)

    except urllib.error.HTTPError as error:
        sys.exit(
            f"Jenkins HTTP error: {error.code} {error.reason}"
        )

    except urllib.error.URLError as error:
        sys.exit(f"Jenkins connection error: {error.reason}")


def get_json(path):
    with request(path) as response:
        return json.load(response)


job_path = "/".join(
    f"job/{urllib.parse.quote(part, safe='')}"
    for part in JENKINS_JOB.split("/")
)

print("=" * 60)
print("TRIGGERING JENKINS DEPLOYMENT")
print("=" * 60)


print(f"Jenkins Job: {JENKINS_JOB}")
print(f"Dry Run: {DRY_RUN}")

payload = urllib.parse.urlencode({
    key: str(value).lower() if isinstance(value, bool) else str(value)
    for key, value in parameters.items()
}).encode()

with request(
    f"{job_path}/buildWithParameters",
    payload
) as response:

    queue_url = response.headers.get("Location")

    if not queue_url:
        sys.exit("Jenkins did not return a queue location")

queue_id = urllib.parse.urlparse(
    queue_url
).path.rstrip("/").split("/")[-1]

if not queue_id.isdigit():
    sys.exit("Invalid Jenkins queue ID")

print(f"Queue ID: {queue_id}")

# Wait for Jenkins to assign a build number.

build_number = None

for attempt in range(60):

    queue = get_json(f"queue/item/{queue_id}/api/json")

    if queue.get("cancelled"):
        sys.exit("Jenkins build was cancelled")

    if queue.get("executable"):
        build_number = int(queue["executable"]["number"])
        break

    print("Waiting for Jenkins executor...")
    time.sleep(5)

if build_number is None:
    sys.exit("Timed out waiting for Jenkins executor")

build_url = f"{JENKINS_URL}/{job_path}/{build_number}/"

print(f"Build Number: {build_number}")
print(f"Build URL: {build_url}")

# Wait for Jenkins to complete.

for attempt in range(120):

    build = get_json(
        f"{job_path}/{build_number}/api/json"
    )

    result = build.get("result")

    if not build.get("building") and result:

        print("=" * 60)
        print(f"JENKINS RESULT: {result}")
        print("=" * 60)

        if result == "SUCCESS":
            sys.exit(0)

        sys.exit(1)

    print("Deployment in progress...")
    time.sleep(5)

sys.exit("Timed out waiting for Jenkins deployment")