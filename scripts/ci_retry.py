#!/usr/bin/env python3
"""Rerun a failed CI or autofix.ci run once when only infrastructure steps failed."""

from __future__ import annotations

import json
import logging
import os
import subprocess
from typing import TypedDict, cast

GATES = {"CI": "Finished CI", "autofix.ci": "Finished autofix"}
GATE_STEP = "CI Result"

INFRASTRUCTURE_STEPS = frozenset(
    {
        "Set up job",
        "Complete job",
        "Initialize containers",
        "Stop containers",
        "Checkout code",
        "Setup | Checkout",
        "Check out the author check",
        "Setup | Rust",
        "Setup | Rust-Cache",
        "Setup | Clippy",
        "Setup | uv",
        "Setup | pnpm",
        "Setup | pnpm for the tests",
        "Setup | Node",
        "Setup | Node.js",
        "Setup | Playwright dependencies",
        "Setup | Pull Docker images",
        "Download E2E images",
        "Load E2E images",
        "Log in to the Container registry",
        "Pre-pull buildkit image with retry",
        "Restore the cargo cache",
        "Restore and save the cargo cache",
        "Inject the cargo cache into the builder",
    }
)
INFRASTRUCTURE_PREFIXES = (
    "Set up ",
    "Install ",
    "Post ",
    "Setup | Set up ",
    "Setup | Install ",
    "Setup | Cache ",
    "Setup | Download ",
    "Fix | Install ",
    "Run actions/checkout@",
    "Run BRAINSia/free-disk-space@",
    "Run docker/setup-buildx-action@",
    "Run dorny/paths-filter@",
    "Run pnpm/action-setup@",
    "Run Swatinem/rust-cache@",
)


logger = logging.getLogger(__name__)


class Step(TypedDict):
    name: str
    conclusion: str | None


class Job(TypedDict):
    name: str
    conclusion: str | None
    steps: list[Step]


class JobsPage(TypedDict):
    jobs: list[Job]


def infrastructure_step(name: str) -> bool:
    """Whether a failure of the step named `name` is a failure of the infrastructure."""
    return name in INFRASTRUCTURE_STEPS or name.startswith(INFRASTRUCTURE_PREFIXES)


def failed_steps(job: Job) -> list[str]:
    """Return the names of the job's failed steps."""
    return [step["name"] for step in job["steps"] if step["conclusion"] == "failure"]


def failed_in_infrastructure(job: Job) -> bool:
    """Whether the job failed only in infrastructure steps."""
    failed = failed_steps(job)
    return bool(failed) and all(infrastructure_step(name) for name in failed)


def retryable(workflow: str, jobs: list[Job]) -> bool:
    """Whether a run of `workflow` with these jobs failed only in infrastructure steps."""
    gate = GATES.get(workflow)
    if gate is None:
        return False
    if any(job["conclusion"] not in {"success", "failure", "skipped"} for job in jobs):
        return False
    failed = [job for job in jobs if job["conclusion"] == "failure"]
    gates = [job for job in failed if job["name"] == gate]
    primary = [job for job in failed if job["name"] != gate]
    return (
        len(gates) == 1
        and failed_steps(gates[0]) == [GATE_STEP]
        and bool(primary)
        and all(failed_in_infrastructure(job) for job in primary)
    )


def gh_api(*args: str) -> str:
    """Call the GitHub API through the gh CLI."""
    return subprocess.check_output(["gh", "api", *args], text=True)  # noqa: S603, S607


def retry_failed_run(repository: str, run_id: str) -> None:
    """Rerun the failed jobs of run `run_id`, and their dependents, if only infrastructure failed."""
    path = f"repos/{repository}/actions/runs/{run_id}"
    run = json.loads(gh_api(path))
    if run["run_attempt"] != 1:
        logger.info("This run already has a retry.")
        return
    pages = cast("list[JobsPage]", json.loads(gh_api("--paginate", "--slurp", f"{path}/attempts/1/jobs?per_page=100")))
    if not retryable(run["name"], [job for page in pages for job in page["jobs"]]):
        logger.info("This run failed outside the infrastructure steps.")
        return
    gh_api("--method", "POST", f"{path}/rerun-failed-jobs")
    logger.info("Rerunning the failed jobs.")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    retry_failed_run(os.environ["GITHUB_REPOSITORY"], os.environ["RUN_ID"])
