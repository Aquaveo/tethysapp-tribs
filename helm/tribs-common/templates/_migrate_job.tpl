{{/*
A Job, run as a post-install/post-upgrade hook, that runs the app's pending data migrations (tribs migrate). A
migration that fails as a whole fails the release; its reason is in the Job's log and in `tribs migrate --list`, and
the next release tries it again. One whose datasets partly fail is recorded as incomplete and does not. The run stops
by itself after timeBudgetSeconds, between datasets, and the next release continues it: keep that shorter than
activeDeadlineSeconds by more than the slowest dataset takes, or the Job is ended part way through one. On a new
install the app has not created its database yet, so the Job finds nothing to do.

Takes a dict:
  root:     the parent chart's context
  public:   as for tribs-common.dataServicesEnv
  fullname: the parent chart's full name (the Job is "<fullname>-migrate")
  labels:   the parent chart's common labels
*/}}
{{- define "tribs-common.migrateJob" -}}
{{- $v := .root.Values -}}
{{- $m := $v.migrations | default dict -}}
{{- if ne (toString $m.enabled) "false" }}
{{- $deadline := int ($m.activeDeadlineSeconds | default 3300) -}}
{{- $budget := int ($m.timeBudgetSeconds | default 2700) -}}
{{- if ge $budget $deadline }}
{{- fail (printf "migrations.timeBudgetSeconds (%d) must be less than migrations.activeDeadlineSeconds (%d), by more than the slowest dataset takes" $budget $deadline) }}
{{- end }}
apiVersion: batch/v1
kind: Job
metadata:
  name: {{ .fullname }}-migrate
  labels:
{{ .labels | indent 4 }}
  annotations:
    "helm.sh/hook": post-install,post-upgrade
    "helm.sh/hook-weight": "0"
    # Kept after it runs, for its log; replaced by the next release's Job
    "helm.sh/hook-delete-policy": before-hook-creation
spec:
  # Not retried here: the migration that failed is recorded, and the next release retries it
  backoffLimit: 0
  activeDeadlineSeconds: {{ $deadline }}
  template:
    metadata:
      labels:
        app.kubernetes.io/name: {{ .fullname }}-migrate
        app.kubernetes.io/instance: {{ .root.Release.Name }}
    spec:
      restartPolicy: Never
      {{- with $v.imagePullSecrets }}
      imagePullSecrets:
        {{- toYaml . | nindent 8 }}
      {{- end }}
      containers:
        - name: migrate
          image: "{{ $v.image.repository }}:{{ $v.image.tag }}"
          imagePullPolicy: {{ $v.image.pullPolicy }}
          # The urls are made as the image's startup (docker/salt/tethys_app.sls) makes them for tribs init and for
          # the GeoServer service's public url
          command:
            - /bin/bash
            - -c
          args:
            - >-
              exec micromamba run -n "$CONDA_ENV_NAME" tribs migrate
              "postgresql://$APP_DB_USERNAME:$APP_DB_PASSWORD@$APP_DB_HOST:$APP_DB_PORT/tribs_primary_db"
              "$TETHYS_GS_PROTOCOL://$TETHYS_GS_USERNAME:$TETHYS_GS_PASSWORD@$TETHYS_GS_HOST:$TETHYS_GS_PORT/geoserver/rest/"
              --gs-public-url "$TETHYS_GS_PROTOCOL_PUB://$TETHYS_GS_HOST_PUB$PORT_SEPARATOR$TETHYS_GS_PORT_PUB"
              --time-budget {{ $budget }}
          env:
            {{- include "tribs-common.dataServicesEnv" . | nindent 12 }}
          resources:
            {{- toYaml ($m.resources | default $v.resources) | nindent 12 }}
          volumeMounts:
            - name: condor-fdb-root
              mountPath: {{ $v.tethys.app.condor_fdb_root.mountPath }}
      volumes:
        - name: condor-fdb-root
          persistentVolumeClaim:
            claimName: {{ $v.condor.worker.persistentVolumeClaim.name }}
      {{- with $v.nodeSelector }}
      nodeSelector:
        {{- toYaml . | nindent 8 }}
      {{- end }}
      {{- with $v.affinity }}
      affinity:
        {{- toYaml . | nindent 8 }}
      {{- end }}
      {{- with $v.tolerations }}
      tolerations:
        {{- toYaml . | nindent 8 }}
      {{- end }}
{{- end }}
{{- end }}
