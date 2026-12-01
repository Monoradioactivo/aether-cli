const RELEASE_LABEL = /^v[1-9][0-9]{0,8}$/;

export function throwForInvalidReleaseLabel(label: string): void {
  if (typeof label !== "string" || !RELEASE_LABEL.test(label)) {
    throw new Error(`Invalid release label ${JSON.stringify(label)}. A label is "v" and a number, such as v4.`);
  }
}
