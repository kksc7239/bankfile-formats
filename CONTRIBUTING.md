# Contributing

Thanks for helping. Bug reports with a minimal file that shows the problem are
the most useful contribution. **Never attach a real payment or statement
file**: replace names, account numbers and amounts with invented ones first.

## Setup

```sh
npm install
npm run typecheck
npm test
npm run build
```

Node 20 or later. No runtime dependencies may be added.

## Ground rules

- Every format lives in `src/<format>/` with the same shape: `fields.ts`
  (layouts), `codes.ts`, `parse.ts` (never throws), `validate.ts`,
  `generate.ts` (payment formats; never truncates or rounds), `table.ts`, and
  an `index.ts` that is the public entry point.
- The library must keep running in browsers and Web Workers: no Node APIs and
  no DOM outside `src/cli/`. `npm run typecheck` enforces this.
- A new or changed rule needs a public source. Record it in
  `docs/<format>-sources.md` (where it comes from, and where sources disagree)
  and choose the severity accordingly: an error only when the format itself
  requires it, a `bank-practice` warning when only some banks do.
- Add a unit test with a minimal failing input for every validation rule.
- Never claim that a file will be accepted by a bank or a scheme.
- Test fixtures must be invented, or third-party files whose licence allows
  redistribution, kept with their licence and notice files.
