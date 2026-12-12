# Superlote 28: deterministic HML MinIO boot; existing S3 volume and credentials remain unchanged.
FROM pgsty/minio:RELEASE.2026-08-04T00-00-00Z
EXPOSE 9000 9001
ENTRYPOINT ["/usr/bin/docker-entrypoint.sh"]
CMD ["minio", "server", "/data", "--console-address", ":9001"]
