# Vendored fonts

Two font families are committed here as static files. They are not npm
dependencies of any package.

## License

Both families are licensed under the SIL Open Font License 1.1. The full text
and copyright line for each family is in the `OFL.txt` beside its files.
Neither copyright line declares a Reserved Font Name. The files are unmodified
copies of the upstream builds.

| Family     | Copyright line                                |
| ---------- | --------------------------------------------- |
| Spectral   | Copyright 2017 The Spectral Project Authors   |
| Space Mono | Copyright 2016 The Space Mono Project Authors |

## Sources

- `.woff2` files: npm tarballs `@fontsource/spectral@5.3.0` and
  `@fontsource/space-mono@5.3.0` (`files/*-latin-<weight>-normal.woff2`).
  - https://fontsource.org/fonts/spectral
  - https://fontsource.org/fonts/space-mono
- `OFL.txt`: the upstream `google/fonts` repository, `main` branch.
  - https://github.com/google/fonts/blob/main/ofl/spectral/OFL.txt
  - https://github.com/google/fonts/blob/main/ofl/spacemono/OFL.txt
- Upstream projects:
  - https://github.com/productiontype/Spectral
  - https://github.com/googlefonts/spacemono

## Files

Latin subset only, upright style only.

| File                                           | Weight | Bytes |
| ---------------------------------------------- | ------ | ----- |
| `spectral/spectral-latin-500-normal.woff2`     | 500    | 22836 |
| `spectral/spectral-latin-600-normal.woff2`     | 600    | 22936 |
| `space-mono/space-mono-latin-400-normal.woff2` | 400    | 16520 |
| `space-mono/space-mono-latin-700-normal.woff2` | 700    | 16724 |

Total: 79016 bytes.

The Latin subset covers Basic Latin and Latin-1 Supplement. Characters outside
it (for example Polish or Czech letters) fall back to the next font in the
stack. Latin Extended files exist in the same packages and can be added later.
