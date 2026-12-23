# tribs-common

A Helm library chart: named templates the tRIBS app charts share, so they are written once. It makes no resources
itself. Used by `helm/tribs` in this repository and by the tethysapp-fhmb chart, which has this repository as a
submodule:

```yaml
# Chart.yaml
dependencies:
- name: 'tribs-common'
  repository: 'file://../tribs-common'   # tethysapp-fhmb: file://../../tethysapp-tribs/helm/tribs-common
  version: '0.1.0'
```

Both templates take a dict: `root`, the parent chart's context (`.`), and `public`, the values of whatever exposes the
app to the browser (`.Values.ingress` or `.Values.gateway`), from which `hosts[0].host` and `tls` give the public
GeoServer url.

## `tribs-common.dataServicesEnv`

The container `env` entries for the primary database server, GeoServer (the url the app uses and the one the browser
reaches) and the file database root:

```yaml
env:
  {{- include "tribs-common.dataServicesEnv" (dict "root" . "public" .Values.ingress) | nindent 12 }}
```

## `tribs-common.migrateJob`

A Job, run as a Helm post-install/post-upgrade hook, that runs the app's pending data migrations (`tribs migrate`;
see "Data Migrations" in the repository's README). Also takes `fullname` and `labels`, from the parent chart's helpers:

```yaml
# templates/migrate-job.yaml
{{ include "tribs-common.migrateJob" (dict "root" . "public" .Values.ingress
    "fullname" (include "tribs.fullname" .) "labels" (include "tribs.labels" .)) }}
```

Values it reads from the parent chart: `image`, `imagePullSecrets`, `resources`, `nodeSelector`, `affinity`,
`tolerations`, `tethys.app.condor_fdb_root.mountPath`, `condor.worker.persistentVolumeClaim.name`, those of
`tribs-common.dataServicesEnv`, and these, all optional:

```yaml
migrations:
  enabled: true                  # false: no Job
  timeBudgetSeconds: 2700        # the run stops by itself, between datasets, after this long
  activeDeadlineSeconds: 3300    # the Job is ended after this long
  resources: {}                  # empty: the app's resources
```

Helm waits for the Job, and its default `--timeout` is 5 minutes: give `helm upgrade` a longer one than
`activeDeadlineSeconds`, e.g. `--timeout 60m`. Keep `timeBudgetSeconds` shorter than `activeDeadlineSeconds` by more
than the slowest dataset takes, plus the time the Job's pod takes to start (the chart refuses a budget that is not
shorter): a run that reaches the budget stops between datasets and is recorded as incomplete,
and the next release continues it, while a Job that reaches the deadline is ended part way through a dataset and
fails the release. A migration that fails as a whole fails the release. One whose datasets partly fail, or that
stopped at the budget, does not: the Job's log then ends with a line that says "Passed with warnings" (after a colour code), and
`tribs migrate --list` shows what is left. A Job only passes or fails, so a deploy pipeline that should show the
warning has to look for that line in the Job's log after `helm upgrade` (tethysapp-fhmb's Deploy to GKE job does,
and ends as passed with warnings). The Job is kept for its log until the next release replaces it.
