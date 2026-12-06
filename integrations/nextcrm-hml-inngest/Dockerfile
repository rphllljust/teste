# Superlote 28: deterministic HML Inngest boot; existing SQLite volume remains unchanged.
FROM inngest/inngest:v1.53.0
# Prevent the self-hosted CLI's own telemetry from posting with a hardcoded, unrecognized event key.
# All application event and signing keys remain required; only CLI usage tracking is disabled.
ENV DO_NOT_TRACK=1
EXPOSE 8288
ENTRYPOINT ["/bin/inngest"]
CMD ["start", "--host", "0.0.0.0", "--port", "8288", "--sdk-url", "http://nextcrm-web-hml.railway.internal:3000/api/inngest", "--poll-interval", "60", "--sqlite-dir", "/var/lib/inngest"]
