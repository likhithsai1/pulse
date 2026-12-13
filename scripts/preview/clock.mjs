// Loaded into the preview server only (NODE_OPTIONS=--import). It moves the server's clock by
// PREVIEW_CLOCK_OFFSET_MS, so every capture sees the demo at the same time of day, after last night's sleep and
// the morning's data have synced. The clock still runs; only its starting point moves.
const offset = Number(process.env.PREVIEW_CLOCK_OFFSET_MS || 0);
if (offset) {
  const RealDate = Date;
  class ShiftedDate extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(RealDate.now() + offset);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  // Its own copies of Date.UTC and Date.parse: code that rebuilds Date from its own properties needs them.
  for (const key of ["UTC", "parse"]) Object.defineProperty(ShiftedDate, key, Object.getOwnPropertyDescriptor(RealDate, key));
  globalThis.Date = ShiftedDate;
}
