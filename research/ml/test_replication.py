"""The S0-14 criterion, and a check that the replication only reads the preserved data."""

import hashlib
from pathlib import Path

import pytest

from evaluator_replication import REPO_ROOT, ROUND2, run

EXPERIMENTS = REPO_ROOT / "experiments"
DATA_FILES = ("round2/data_f_main.csv", "round2/data_f_shift.csv")


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest_hashes() -> dict[str, str]:
    """The lines of experiments/MANIFEST.sha256, as path -> hash."""
    hashes = {}
    for line in (EXPERIMENTS / "MANIFEST.sha256").read_text(encoding="utf-8").splitlines():
        digest, path = line.split("  ", 1)
        hashes[path] = digest
    return hashes


def files_under(folder: Path) -> list[str]:
    return sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*"))


@pytest.fixture(scope="module")
def replication() -> dict:
    """Runs the replication once, with the state of the preserved folder before and after it."""
    before = {name: sha256_of(EXPERIMENTS / name) for name in DATA_FILES}
    listing_before = files_under(ROUND2)
    result = run()
    after = {name: sha256_of(EXPERIMENTS / name) for name in DATA_FILES}
    listing_after = files_under(ROUND2)
    return {
        "result": result,
        "before": before,
        "after": after,
        "listing_before": listing_before,
        "listing_after": listing_after,
    }


def test_the_data_is_the_preserved_data_and_is_left_unchanged(replication):
    manifest = manifest_hashes()
    for name in DATA_FILES:
        assert replication["before"][name] == manifest[name]
        assert replication["after"][name] == manifest[name]
    assert replication["listing_after"] == replication["listing_before"]


def test_sample_sizes(replication):
    result = replication["result"]
    assert len(result["features"]) == 17
    # The criterion of S0-14.
    assert result["train_games"] == 2400
    assert result["test_games"] == 600
    assert result["rows"] == 56066
    # The first line of experiments/round2/out_f_train.txt.
    assert result["train_rows"] == 44944
    assert result["test_rows"] == 11122
    assert result["train_rows"] + result["test_rows"] == result["rows"]
    assert result["shift_games"] == 800
    assert result["shift_rows"] == 22767


def test_held_out_log_loss(replication):
    """The criterion of S0-14: each value within 0.001 of the one round 2 reported."""
    held_out = replication["result"]["held_out"]
    assert held_out["all_features"] == pytest.approx(0.5661, abs=0.001)
    assert held_out["hp_only"] == pytest.approx(0.5767, abs=0.001)
    assert held_out["all_features"] < held_out["hp_only"]


def test_shifted_log_loss(replication):
    """Not part of the criterion. The values are those of experiments/round2/out_f_train.txt."""
    shifted = replication["result"]["shifted"]
    assert shifted["all_features"] == pytest.approx(0.6000, abs=0.001)
    assert shifted["hp_only"] == pytest.approx(0.5961, abs=0.001)
