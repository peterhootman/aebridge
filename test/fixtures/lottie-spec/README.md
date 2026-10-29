# Vendored Lottie schema

`lottie.schema.json` is the Lottie specification's JSON Schema (lottie-spec 1.0.1, `$version` 10001), assembled from the
per-file schema of github.com/lottie/lottie-spec at commit 4b55957472f8718e34e9c1298f0e8f021b6c597f (2026-05-29): every
`schema/<group>/<name>.json` became `$defs.<group>.<name>` under `schema/root.json`, and the two enum lists the
specification's own tooling generates (the `ty` values an unknown layer or shape must not have) were filled from the
layer and shape files. The specification is under the Community Specification License 1.0 (its code under MIT); see the
repository's License.md. `test/lottie-schema.test.ts` validates every projection the tests produce against it (12.1).
