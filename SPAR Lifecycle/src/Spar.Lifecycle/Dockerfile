# Linux container for Railway (or any Docker host). Build context = this project folder.
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY Spar.Lifecycle.csproj ./
RUN dotnet restore Spar.Lifecycle.csproj
COPY . ./
RUN dotnet publish Spar.Lifecycle.csproj -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
COPY --from=build /out ./
# Sri Lanka time for due dates, SLA clocks and backups; Railway's proxy sends X-Forwarded-For/Proto
ENV TZ=Asia/Colombo     ASPNETCORE_HTTP_PORTS=8080     ASPNETCORE_FORWARDEDHEADERS_ENABLED=true     DOTNET_RUNNING_IN_CONTAINER=true
# App_Data holds encryption keys and the setup key: mount a Railway volume at /app/App_Data
RUN mkdir -p /app/App_Data
EXPOSE 8080
ENTRYPOINT ["dotnet", "Spar.Lifecycle.dll"]
