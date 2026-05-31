# animus-subject-usgs-instantaneous-values

USGS instantaneous water values subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-usgs-instantaneous-values --require-signature
```

## Configuration

Optional environment:

- `USGS_IV_API_URL` defaults to `https://waterservices.usgs.gov/nwis/iv/`.
- `USGS_SITES` is a comma-separated list of USGS site ids. Defaults to `01646500`.
- `USGS_PARAMETER_CD` is a comma-separated list of USGS parameter codes. Defaults to `00060` for streamflow.
- `USGS_PERIOD` is an ISO-8601 period used when start/end are not set. Defaults to `PT2H`.
- `USGS_START_DT` passes a service start datetime.
- `USGS_END_DT` passes a service end datetime.
- `USGS_SITE_STATUS` filters site status. Defaults to `all`.
- `USGS_QUERY` applies a local text query to observation metadata.
- `USGS_LIMIT` caps each list page between 1 and 500 observations. Defaults to `100`.

## Subject Kind

This plugin serves `usgs.instantaneous_value` subjects. Subject ids are shaped as:

```text
usgs.instantaneous_value:01646500:00060:2026-05-30T19%3A50%3A00.000-04%3A00:<encoded-observation-payload>
```

The plugin maps public USGS instantaneous value observations to Animus subjects.
Site metadata, variable metadata, value, numeric value, unit, qualifiers,
observation time, location coordinates, and raw observation metadata are
preserved in `custom`.

## Source

The default source is the public USGS WaterServices instantaneous values API:

- `https://waterservices.usgs.gov/docs/instantaneous-values/instantaneous-values-details/`

USGS notes that WaterServices will be decommissioned in early 2027 in favor of
the newer APIs hosted at `https://api.waterdata.usgs.gov`.
