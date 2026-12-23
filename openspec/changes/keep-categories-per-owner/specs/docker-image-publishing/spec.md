## MODIFIED Requirements

### Requirement: Publish both runtime targets as public GHCR images

The publication workflow MUST publish the repository's two existing Docker
runtime targets, unmodified, as separate `linux/amd64` images in GitHub
Container Registry: the composed target `server` as
`ghcr.io/<owner>/line-mcp-full` and the standalone target `line-mcp` as
`ghcr.io/<owner>/line-mcp`. Both packages MUST be public, and an anonymous
`docker pull` MUST succeed. Published images MUST retain the `Dockerfile`'s
non-root runtime user, `/data` volume, and `HEALTHCHECK`.

#### Scenario: A release publishes both images

- **WHEN** the workflow publishes a release
- **THEN** `ghcr.io/<owner>/line-mcp-full` and `ghcr.io/<owner>/line-mcp` exist
  for that release, each built from its own target
- **AND** an unauthenticated `docker pull` succeeds
- **AND** each image starts and passes its `HEALTHCHECK`

#### Scenario: The composed and standalone images stay distinct

- **WHEN** either image is pulled
- **THEN** the composed image exposes every tool of the composed server
- **AND** the standalone image exposes only the five messenger tools
