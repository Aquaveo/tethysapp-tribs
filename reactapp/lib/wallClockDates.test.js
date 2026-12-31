import { wallClockString, withWallClockDates } from "./wallClockDates";

describe("wallClockString", () => {
  it("gives the date and time as the browser shows them, with no time zone", () => {
    // Made from local parts, so the expected string is the same in any time zone
    expect(wallClockString(new Date(2021, 6, 20, 0, 0, 0))).toBe("2021-07-20T00:00:00");
    expect(wallClockString(new Date(1996, 11, 31, 23, 5, 9))).toBe("1996-12-31T23:05:09");
  });

  it("reads back as the same local time", () => {
    const date = new Date(2021, 6, 20, 13, 30, 0);

    expect(new Date(Date.parse(wallClockString(date))).getTime()).toBe(date.getTime());
  });

  it("writes a year before 1000 with four digits", () => {
    const date = new Date(2021, 0, 2, 3, 4, 5);
    date.setFullYear(987);

    expect(wallClockString(date)).toBe("0987-01-02T03:04:05");
  });

  it("gives null for an invalid date", () => {
    expect(wallClockString(new Date("not a date"))).toBeNull();
  });
});

describe("withWallClockDates", () => {
  it("replaces the dates at any depth and leaves the other values", () => {
    const values = {
      id: "abc",
      input_file: {
        run_parameters: { time_variables: { STARTDATE: new Date(2021, 6, 20), RUNTIME: 168, GWSTEP: null } },
        list: [new Date(2000, 0, 1, 6), "text", 3],
      },
    };

    expect(withWallClockDates(values)).toEqual({
      id: "abc",
      input_file: {
        run_parameters: { time_variables: { STARTDATE: "2021-07-20T00:00:00", RUNTIME: 168, GWSTEP: null } },
        list: ["2000-01-01T06:00:00", "text", 3],
      },
    });
  });

  it("passes on a file or another object that is not a plain one as it is", () => {
    class Station {
      constructor() {
        this.since = new Date(2021, 6, 20);
      }
    }
    const file = new File(["rain"], "rain.mdf");
    const station = new Station();

    const result = withWallClockDates({ file: { file }, station });

    expect(result.file.file).toBe(file);
    expect(result.station).toBe(station);
    expect(station.since).toBeInstanceOf(Date);
  });

  it("does not change the values it was given", () => {
    const start = new Date(2021, 6, 20);
    const values = { STARTDATE: start };

    withWallClockDates(values);

    expect(values.STARTDATE).toBe(start);
  });
});
