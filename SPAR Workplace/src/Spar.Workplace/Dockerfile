# SPAR Workplace – Linux container (Docker, Railway or any container host). Build context = this project folder.
#   docker build -t spar-workplace .
# Configuration comes from environment variables, e.g.
#   ConnectionStrings__Workplace="Host=db;Port=5432;Database=SPARWorkplaceDB;Username=spar_workplace;Password=…"
# See deploy/docker-compose.yml for a complete setup with PostgreSQL.
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY Spar.Workplace.csproj ./
RUN dotnet restore Spar.Workplace.csproj
COPY . ./
RUN dotnet publish Spar.Workplace.csproj -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
# pg_dump 17 (official PostgreSQL apt repository – Debian's own client is too old for a PostgreSQL 17 server) for the
# optional database dumps (Backups:DumpFolder); curl for the health check
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /out ./
# Sri Lanka time for due dates, SLA clocks and backups; proxies (Railway, nginx, Traefik) send X-Forwarded-For/Proto
ENV TZ=Asia/Colombo \
    ASPNETCORE_HTTP_PORTS=8080 \
    ASPNETCORE_FORWARDEDHEADERS_ENABLED=true \
    DOTNET_RUNNING_IN_CONTAINER=true
# App_Data holds the encryption key ring, the setup key and Web Push keys: mount a volume at /app/App_Data
RUN mkdir -p /app/App_Data /backups && chown -R app:app /app/App_Data /backups
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD curl -fsS http://localhost:8080/api/status > /dev/null || exit 1
ENTRYPOINT ["dotnet", "Spar.Workplace.dll"]
