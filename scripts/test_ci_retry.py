from __future__ import annotations

import pytest
from ci_retry import Job, Step, failed_in_infrastructure, infrastructure_step, retryable


def make_job(name: str, *failed: str, conclusion: str | None = "failure") -> Job:
    """Build a job that passed `Set up job` and then failed the steps named in `failed`."""
    steps: list[Step] = [{"name": "Set up job", "conclusion": "success"}]
    steps += [{"name": step, "conclusion": "failure"} for step in failed]
    return {"name": name, "conclusion": conclusion, "steps": steps}


CI_GATE = make_job("Finished CI", "CI Result")
AUTOFIX_GATE = make_job("Finished autofix", "CI Result")


@pytest.mark.parametrize(
    "step",
    [
        "Set up job",
        "Complete job",
        "Initialize containers",
        "Stop containers",
        "Checkout code",
        "Setup | Checkout",
        "Check out the author check",
        "Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
        "Run Swatinem/rust-cache@d1527c8f67ef9af357290475d4af4b0fab8f12e0",
        "Run pnpm/action-setup@08c4be7e2e672a47d11bd04269e27e5f3e8529cb",
        "Run docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069",
        "Run dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d",
        "Run BRAINSia/free-disk-space@7048ffbf50819342ac964ef3998a51c2564a8a75",
        "Set up uv",
        "Install dependencies",
        "Install cargo-shear",
        "Install cargo-nextest",
        "Install cargo-sort",
        "Install Browser",
        "Setup | Rust",
        "Setup | Rust-Cache",
        "Setup | Clippy",
        "Setup | uv",
        "Setup | pnpm",
        "Setup | pnpm for the tests",
        "Setup | Node",
        "Setup | Node.js",
        "Setup | Set up pnpm",
        "Setup | Set up Node.js",
        "Setup | Pull Docker images",
        "Setup | Playwright dependencies",
        "Setup | Install Playwright dependencies",
        "Setup | Install browser",
        "Setup | Install martin",
        "Setup | Install Java",
        "Setup | Install tools",
        "Setup | Install dependencies",
        "Setup | Cache fixture clip",
        "Setup | Cache basemap sources",
        "Setup | Download planetiler schemas",
        "Fix | Install cargo-insta",
        "Fix | Install yq for YAML conversion",
        "Download E2E images",
        "Load E2E images",
        "Log in to the Container registry",
        "Pre-pull buildkit image with retry",
        "Restore the cargo cache",
        "Restore and save the cargo cache",
        "Inject the cargo cache into the builder",
        "Post Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
        "Post Setup | Rust-Cache",
        "Post Build and push Docker image",
    ],
)
def test_infrastructure_steps_are_recognized(step: str) -> None:
    """The steps that set up the runner, its tools, and its inputs are infrastructure."""
    assert infrastructure_step(step)


@pytest.mark.parametrize(
    "step",
    [
        "CI Result",
        "Check auto-merge's squash message",
        "Check the commits",
        "Check the pull request's author",
        "Test the author check",
        "Build and push Docker image",
        "Attest",
        "Upload image for end-to-end tests",
        "Run cargo nextest run --no-run --locked",
        "Run cargo nextest run --locked --profile ci",
        "Run cargo test --doc --locked",
        "Run cargo clippy --all-targets --all-features -- -D warnings",
        "Run cargo shear",
        "Run pnpm run lint",
        "Run pnpm run type-check",
        "Run uv run pytest data",
        "Run mypy",
        "Export the location tables",
        "Wait for server to become ready",
        "Create .env file for docker-compose",
        "Run API tests",
        "Run UI tests (details)",
        "Setup | Build Docker images",
        "Setup | Build fixture clip",
        "Setup | Build the examples",
        "Setup | Start Docker services",
        "Setup | Create .env file for docker-compose",
        "Setup | Setup Git to run feedback unit-tests",
        "Render end-to-end",
        "Test basemap layers against the spec",
        "Run style validation",
        "Fix | Sort Cargo.toml",
        "Fix | Compile server",
        "Fix | Wait for server startup",
        "Fix | Update OpenAPI spec",
        "Check | prek result",
        "Run autofix-ci/action@c5b2d67aa2274e7b5a18224e8171550871fc7e4a",
        "Run rustup update stable && rustup default stable",
    ],
)
def test_code_and_test_steps_are_not_infrastructure(step: str) -> None:
    """Build, test, lint, and gate steps are never infrastructure, nor are unknown or command-named steps."""
    assert not infrastructure_step(step)


@pytest.mark.parametrize(
    "failed",
    [
        ["Setup | Pull Docker images"],
        ["Initialize containers"],
        ["Install Browser"],
        ["Setup | pnpm", "Post Setup | pnpm"],
    ],
)
def test_a_ci_run_that_failed_only_in_infrastructure_retries(failed: list[str]) -> None:
    """A CI run whose only failed job failed in infrastructure steps retries."""
    jobs = [
        make_job("e2e / api-tests", *failed),
        make_job("server / tests", conclusion="success"),
        make_job("map / build", conclusion="skipped"),
        CI_GATE,
    ]
    assert retryable("CI", jobs)


def test_an_autofix_run_that_failed_only_in_infrastructure_retries() -> None:
    """An autofix.ci run gated by `Finished autofix` retries too."""
    assert retryable("autofix.ci", [make_job("autofix", "Setup | pnpm for the tests"), AUTOFIX_GATE])


def test_infrastructure_failures_in_several_jobs_retry() -> None:
    """Several jobs that each failed in infrastructure steps retry together."""
    jobs = [
        make_job("e2e / ui-tests-desktop (chromium, main)", "Setup | Pull Docker images"),
        make_job("data / data-test", "Install dependencies"),
        CI_GATE,
    ]
    assert retryable("CI", jobs)


@pytest.mark.parametrize(
    "jobs",
    [
        [make_job("server / tests", "Run cargo nextest run --locked --profile ci")],
        [make_job("server-image / build", "Build and push Docker image")],
        [make_job("e2e / api-tests", "Setup | Pull Docker images", "Run API tests")],
        [make_job("e2e / api-tests", "Setup | Pull Docker images"), make_job("webclient / lint", "Run pnpm run lint")],
        [make_job("e2e / ui-tests-desktop (chromium, map)")],
    ],
)
def test_a_ci_run_that_failed_outside_infrastructure_does_not_retry(jobs: list[Job]) -> None:
    """A failed build or test step, or a job without a failed step, fails the run for good."""
    assert not retryable("CI", [*jobs, CI_GATE])


def test_a_failed_squash_message_check_does_not_retry() -> None:
    """The gate's own check of auto-merge's squash message is not infrastructure."""
    gate = make_job("Finished CI", "Check auto-merge's squash message", "CI Result")
    assert not retryable("CI", [make_job("e2e / api-tests", "Setup | Pull Docker images"), gate])


def test_a_gate_that_failed_alone_does_not_retry() -> None:
    """A gate that failed without a failed job has nothing to retry."""
    assert not retryable("CI", [make_job("Finished CI", "Check auto-merge's squash message")])
    assert not retryable("CI", [CI_GATE])


def test_a_run_without_its_gate_does_not_retry() -> None:
    """A run whose workflow's gate did not fail is not retried."""
    assert not retryable("CI", [make_job("e2e / api-tests", "Setup | Pull Docker images")])
    assert not retryable("CI", [make_job("e2e / api-tests", "Setup | Pull Docker images"), AUTOFIX_GATE])


@pytest.mark.parametrize("conclusion", ["cancelled", "timed_out", None])
def test_a_run_with_an_unfinished_job_does_not_retry(conclusion: str | None) -> None:
    """A cancelled, timed out, or unfinished job means the run did not just fail in infrastructure."""
    jobs = [
        make_job("e2e / api-tests", "Setup | Pull Docker images"),
        make_job("server / tests", conclusion=conclusion),
        CI_GATE,
    ]
    assert not retryable("CI", jobs)


def test_other_workflows_do_not_retry() -> None:
    """Only CI and autofix.ci runs retry."""
    jobs = [make_job("zizmor", "Setup | Checkout"), make_job("Finished CI", "CI Result")]
    assert not retryable("Security audit", jobs)


def test_a_job_without_a_failed_step_is_not_an_infrastructure_failure() -> None:
    """A job that timed out or lost its runner may have hung in a test."""
    assert not failed_in_infrastructure(make_job("e2e / api-tests"))
    assert not failed_in_infrastructure({"name": "e2e / api-tests", "conclusion": "failure", "steps": []})
