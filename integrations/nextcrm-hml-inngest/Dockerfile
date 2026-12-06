# Superlote 28: deterministic HML Inngest boot; existing SQLite volume remains unchanged.
FROM inngest/inngest:v1.53.0
EXPOSE 8288
ENTRYPOINT ["/bin/inngest"]
CMD ["start", "--host", "0.0.0.0", "--port", "8288", "--sdk-url", "http://nextcrm-web-hml.railway.internal:3000/api/inngest", "--poll-interval", "60", "--sqlite-dir", "/var/lib/inngest"]
