{{/*
Container env entries for the app's data services: the primary database server, GeoServer (the url the app uses and
the one the browser reaches) and the file database root. Shared by the app container and the migrate Job.

Takes a dict:
  root:   the parent chart's context
  public: the values of what exposes the app to the browser (ingress or gateway): hosts[0].host and tls
*/}}
{{- define "tribs-common.dataServicesEnv" -}}
{{- $v := .root.Values -}}
{{- $publicHost := (index .public.hosts 0).host -}}
{{- $gsService := index $v "geoserver" "geoservercloud" "geoserver" "services" "gateway" "service" -}}
- name: FDB_ROOT_DIR
  value: {{ $v.tethys.app.condor_fdb_root.mountPath | quote }}
- name: APP_DB_HOST
  value: {{ $v.postgis.fullnameOverride | quote }}
- name: APP_DB_PORT
  value: "5432"
- name: APP_DB_USERNAME
  value: {{ $v.tethys.database.tethys_db_superuser | quote }}
- name: APP_DB_PASSWORD
  value: {{ $v.tethys.database.tethys_db_superuser_pass | quote }}
- name: TETHYS_GS_USERNAME
  value: {{ $v.geoserver.env.GEOSERVER_ADMIN_USERNAME.value | quote }}
- name: TETHYS_GS_PASSWORD
  value: {{ $v.geoserver.env.GEOSERVER_ADMIN_PASSWORD.value | quote }}
- name: TETHYS_GS_PROTOCOL
  value: 'http'
- name: TETHYS_GS_HOST
  value: {{ $gsService.name }}
- name: TETHYS_GS_PORT
  value: {{ (index $gsService.ports 0).port | quote }}
- name: TETHYS_GS_HOST_PUB
  value: {{ $publicHost | quote }}
- name: TETHYS_GS_PORT_PUB
  value: {{ if ne $publicHost "localhost" }}""{{ else }}{{ (index $gsService.ports 0).port | quote }}{{ end }}
- name: PORT_SEPARATOR
  value: {{ if ne $publicHost "localhost" }}""{{ else }}":"{{ end }}
- name: TETHYS_GS_PROTOCOL_PUB
  value: "http{{ if .public.tls }}s{{ end }}"
- name: GEOSERVER_CLUSTER_PORTS
  value: "[{{ (index $gsService.ports 0).port }}]"
{{- end }}
