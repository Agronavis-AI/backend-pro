"""Command-line entry point for the Agronavis EO pipeline."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Sequence

from engine.runner import run_credit_suite

from .dataset import build_dataset_v1
from .geometry import load_fields_geojson
from .series import fetch_field_series, write_series


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="eo-pipeline",
        description="Agronavis Rice Carbon MRV EO Pipeline (Sentinel-1/2)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    fetch = sub.add_parser(
        "fetch",
        help="Fetch Sentinel-1 backscatter (VV/VH) and Sentinel-2 NDVI series back to 2017",
    )
    fetch.add_argument("--fields", required=True, help="Path to W1 GeoJSON FeatureCollection")
    target = fetch.add_mutually_exclusive_group(required=True)
    target.add_argument("--field-id", help="Fetch series for a single field_id")
    target.add_argument("--all", action="store_true", help="Fetch series for all valid fields")
    fetch.add_argument("--start", default="2017-01-01", help="Start date YYYY-MM-DD (default 2017-01-01)")
    fetch.add_argument("--end", default=None, help="End date YYYY-MM-DD (default today)")
    fetch.add_argument(
        "--format",
        choices=("csv", "parquet"),
        default="csv",
        help="Output file format (default csv; parquet requires pyarrow)",
    )
    fetch.add_argument("--out-dir", default="eo-pipeline/data/series", help="Output directory")
    fetch.add_argument("--skip-s1", action="store_true", help="Skip Sentinel-1 CDSE fetch")
    fetch.add_argument("--skip-s2", action="store_true", help="Skip Sentinel-2 Earth Search fetch")

    ds = sub.add_parser(
        "dataset-v1",
        help="Build frozen Dataset v1 with radar flags, NDVI phenology, Data Card, and SHA-256 hashes",
    )
    ds.add_argument("--fields", required=True, help="Path to W1 GeoJSON FeatureCollection")
    ds.add_argument("--series-dir", required=True, help="Directory holding B1 field CSV/Parquet files")
    ds.add_argument(
        "--config",
        default="eo-pipeline/config/thresholds.toml",
        help="Path to thresholds.toml config file",
    )
    ds.add_argument("--out-dir", default="eo-pipeline/dist/v1", help="Frozen Dataset v1 output directory")

    eng = sub.add_parser(
        "engine-run",
        help="Run BEE BM AG04.002 credits across all 3 water regimes and factor sensitivity tables",
    )
    eng.add_argument("--seasons", required=True, help="Path to Dataset v1 seasons_v1.csv")
    eng.add_argument(
        "--factors",
        default="eo-pipeline/config/factors.toml",
        help="Path to factors.toml",
    )
    eng.add_argument("--field-records", default=None, help="Optional W2 field-records JSON file")
    eng.add_argument("--salt", default=None, help="Record hash salt (defaults to CARBON_HASH_SALT env)")
    eng.add_argument("--out-dir", default="eo-pipeline/dist/credits", help="Output directory for credit tables")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "fetch":
        fields = load_fields_geojson(args.fields)
        if args.field_id:
            selected = [f for f in fields if f.field_id == args.field_id]
            if not selected:
                parser.error(f"Field ID '{args.field_id}' not found in {args.fields}")
        else:
            selected = [f for f in fields if f.ring is not None]

        out_dir = Path(args.out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        for field in selected:
            rows = fetch_field_series(
                field=field,
                start_date=args.start,
                end_date=args.end,
                include_s1=not args.skip_s1,
                include_s2=not args.skip_s2,
            )
            out_file = out_dir / f"{field.field_id}.{args.format}"
            written = write_series(rows, out_file, fmt=args.format)
            print(f"{field.field_id}: wrote {len(rows)} rows -> {written}")
        return 0

    if args.command == "dataset-v1":
        manifest = build_dataset_v1(
            fields_geojson=args.fields,
            series_dir=args.series_dir,
            config_path=args.config,
            out_dir=args.out_dir,
        )
        print(
            f"Dataset v1 frozen: {manifest['fields_count']} fields, "
            f"{manifest['seasons_count']} seasons, {manifest['passes_count']} passes -> {args.out_dir}"
        )
        return 0

    if args.command == "engine-run":
        manifest = run_credit_suite(
            seasons_csv=args.seasons,
            factors_path=args.factors,
            out_dir=args.out_dir,
            salt=args.salt,
            field_records_path=args.field_records,
        )
        print(
            f"BM AG04.002 complete: {manifest['credit_rows']} regime rows, "
            f"{manifest['sensitivity_rows']} sensitivity rows -> {args.out_dir}"
        )
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
