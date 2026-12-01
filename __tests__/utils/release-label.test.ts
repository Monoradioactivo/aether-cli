import { throwForInvalidReleaseLabel } from "../../script/utils/release-label";

describe("throwForInvalidReleaseLabel", () => {
  it.each(["v1", "v4", "v10", "v999999999"])("accepts %s", (label) => {
    expect(() => throwForInvalidReleaseLabel(label)).not.toThrow();
  });

  it.each(["", " ", "v", "v0", "v01", "4", "V4", "latest", "v4 ", " v4", "v4\n", "v4/..", "..", ".", "v4?x=1", "v1234567890", "v1.0"])(
    "refuses %j and quotes it in the message",
    (label) => {
      expect(() => throwForInvalidReleaseLabel(label)).toThrow(
        `Invalid release label ${JSON.stringify(label)}. A label is "v" and a number, such as v4.`
      );
    }
  );

  it.each([undefined, null, 4])("refuses the non-string %p", (label) => {
    expect(() => throwForInvalidReleaseLabel(label as any)).toThrow(/Invalid release label/);
  });
});
