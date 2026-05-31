import { describe, expect, it } from "vitest";
import {
  cleanText,
  labelsFromObservation,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  observationSubjectId,
  observationUrl,
  observationsFromSeries,
  parseObservationSubjectId,
  priorityFromObservation,
  sortObservations,
  statusFromObservation,
  subjectFromObservation,
  toIso,
  valuesUrl,
} from "./index";

const config = {
  apiUrl: "https://waterservices.usgs.gov/nwis/iv/",
  sites: "01646500",
  parameterCd: "00060",
  period: "PT2H",
  siteStatus: "all",
  limit: 100,
};

const observation = {
  siteCode: "01646500",
  siteName: "POTOMAC RIVER NEAR WASH, DC LITTLE FALLS PUMP STA",
  agencyCode: "USGS",
  network: "NWIS",
  latitude: 38.94977778,
  longitude: -77.12763889,
  variableCode: "00060",
  variableName: "Streamflow, ft³/s",
  variableDescription: "Discharge, cubic feet per second",
  unitCode: "ft3/s",
  value: "28500",
  numericValue: 28500,
  qualifiers: ["P"],
  dateTime: "2026-05-30T19:50:00.000-04:00",
  raw: {
    value: "28500",
    qualifiers: ["P"],
    dateTime: "2026-05-30T19:50:00.000-04:00",
  },
};

const series = {
  sourceInfo: {
    siteName: observation.siteName,
    siteCode: [{ value: "01646500", network: "NWIS", agencyCode: "USGS" }],
    geoLocation: { geogLocation: { latitude: observation.latitude, longitude: observation.longitude } },
  },
  variable: {
    variableCode: [{ value: "00060", network: "NWIS", vocabulary: "NWIS:UnitValues", variableID: 45807197, default: true }],
    variableName: "Streamflow, ft&#179;/s",
    variableDescription: "Discharge, cubic feet per second",
    unit: { unitCode: "ft3/s" },
  },
  values: [
    {
      value: [
        { value: "28400", qualifiers: ["P"], dateTime: "2026-05-30T19:45:00.000-04:00" },
        observation.raw,
      ],
    },
  ],
};

describe("USGS instantaneous value helpers", () => {
  it("cleans text, normalizes dates, builds ids, and parses ids", () => {
    const id = observationSubjectId(observation);
    expect(id.startsWith("usgs.instantaneous_value:01646500:00060:2026-05-30T19%3A50%3A00.000-04%3A00:")).toBe(true);
    expect(parseObservationSubjectId(id)).toEqual(observation);
    expect(cleanText("Streamflow, ft&#179;/s")).toBe("Streamflow, ft³/s");
    expect(toIso("2026-05-30T19:50:00.000-04:00")).toBe("2026-05-30T23:50:00.000Z");
    expect(toIso("bad")).toBe("1970-01-01T00:00:00.000Z");
    expect(() => parseObservationSubjectId("usgs.instantaneous_value:bad")).toThrow(/expected id/);
  });

  it("builds API and observation URLs", () => {
    expect(valuesUrl(config).toString()).toBe("https://waterservices.usgs.gov/nwis/iv/?format=json&sites=01646500&parameterCd=00060&siteStatus=all&period=PT2H");
    expect(valuesUrl({ ...config, startDT: "2026-05-30T00:00:00Z", endDT: "2026-05-30T23:59:59Z" }).toString()).toBe(
      "https://waterservices.usgs.gov/nwis/iv/?format=json&sites=01646500&parameterCd=00060&siteStatus=all&startDT=2026-05-30T00%3A00%3A00Z&endDT=2026-05-30T23%3A59%3A59Z",
    );
    expect(observationUrl(observation)).toBe("https://waterdata.usgs.gov/monitoring-location/01646500/?parameterCode=00060");
  });

  it("maps status, priority, labels, and observations from series", () => {
    expect(nativeStatus(observation)).toBe("provisional");
    expect(nativeStatus({ ...observation, qualifiers: ["A"] })).toBe("approved");
    expect(nativeStatus({ ...observation, qualifiers: ["e"] })).toBe("estimated");
    expect(nativeStatus({ ...observation, qualifiers: [] })).toBe("observed");
    expect(statusFromObservation(observation)).toBe("done");
    expect(priorityFromObservation(observation)).toBe(2);
    expect(priorityFromObservation({ ...observation, qualifiers: ["A"] })).toBe(1);
    expect(labelsFromObservation(observation)).toEqual(["usgs", "water", "instantaneous", "site:01646500", "parameter:00060", "provisional", "unit:ft3-s", "agency:usgs", "qualifier:p"]);
    const mapped = observationsFromSeries(series);
    expect(mapped).toHaveLength(2);
    expect(mapped[1]).toEqual(observation);
  });

  it("maps observations to Animus subjects and filters", () => {
    const subject = subjectFromObservation(observation);
    expect(subject.id).toBe(observationSubjectId(observation));
    expect(subject.kind).toBe("usgs.instantaneous_value");
    expect(subject.title).toBe("POTOMAC RIVER NEAR WASH, DC LITTLE FALLS PUMP STA: Streamflow, ft³/s");
    expect(subject.description).toBe("28500 ft3/s observed at 2026-05-30T23:50:00.000Z");
    expect(subject.status).toBe("done");
    expect(subject.native_status).toBe("provisional");
    expect(subject.priority).toBe(2);
    expect(subject.created_at).toBe("2026-05-30T23:50:00.000Z");
    expect(subject.custom?.numeric_value).toBe(28500);
    expect(matchesConfiguredFilters({ ...config, query: "potomac" }, observation)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "missing" }, observation)).toBe(false);
    expect(matchesFilters(config, observation, { labels_all: ["site:01646500", "parameter:00060"] })).toBe(true);
  });

  it("sorts and windows observations", () => {
    expect(sortObservations([{ ...observation, dateTime: "2026-05-30T19:45:00.000-04:00" }, observation])[0]?.dateTime).toBe("2026-05-30T19:50:00.000-04:00");
    expect(listWindow([1, 2, 3, 4], { cursor: "1", limit: 2 }, 50)).toEqual({ items: [2, 3], nextCursor: "3" });
  });
});
