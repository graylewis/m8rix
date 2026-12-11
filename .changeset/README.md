# Changesets

Every change that should reach users needs a changeset: a small Markdown file
in this folder describing the change and whether it is a patch, minor or major
bump.

```sh
bun changeset
```

`@graylewis/m8rix` and `@graylewis/m8rix-react` are versioned together, so pick either package and
both are released at the same version.

When changesets land on `main`, a "Version Packages" pull request is opened
(or updated). Merging it publishes both packages to npm.
