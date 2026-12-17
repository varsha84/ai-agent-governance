# Runa: .NET backend (stage 1)

The screens are the same React app (`apps/web`). Some data now comes from C#.

## Who answers what

| Request | Answered by |
| --- | --- |
| `GET /v1/agents` (Overview, Agents, Lifecycle) | C# |
| `GET /v1/agents/{id}/runs` and `/evidence` | C# |
| Everything else, including all saving | the original TypeScript |

Policy results are still calculated by the TypeScript code and saved in the database. C# reads them.

## Run it (Windows PowerShell)

You need .NET 10 SDK, Node 20.9+, Docker Desktop. Start in the project's main folder.

1. Database (first time only):

       docker run --name runa-db -e POSTGRES_PASSWORD=postgres -p 54329:5432 -d postgres:16
       docker cp supabase/migrations runa-db:/migrations
       docker exec runa-db sh -c 'for f in /migrations/*.sql; do psql -U postgres -q -v ON_ERROR_STOP=1 -f $f; done'
       docker exec runa-db psql -U postgres -c "alter role trappetarn_app with login password 'localpass';"

   Later, just: `docker start runa-db`

2. Create the file `apps/web/.env`:

       DATABASE_URL=postgres://trappetarn_app:localpass@localhost:54329/postgres
       DASHBOARD_PASSWORD=demo123
       PUBLIC_BASE_URL=http://localhost:3000
       DOTNET_API_URL=http://localhost:5080

3. Terminal 1, the C# backend:

       dotnet run --project dotnet/Runa.Api

4. Terminal 2, sample data (first time only) and the screens:

       npm install -g pnpm@10.28.0
       pnpm install
       pnpm seed
       pnpm --filter @trappetarn/web dev

Open http://localhost:3000 (any user name, password `demo123`).

To go back to TypeScript only, delete the `DOTNET_API_URL` line and restart the screens.

## Where to read the C# code

1. `Program.cs`: start here, the three endpoints
2. `Services/AgentListService.cs`: builds the agent list, step by step
3. `Rules/`: risk, permissions, AI Act level, status, owner lookup
4. `Data/`: one class per database table

## Deploy later

Set these in Azure App Service: `ConnectionStrings__Runa`, `DashboardPassword`, `PublicBaseUrl`.
Set `DOTNET_API_URL` in Vercel to the Azure address. The password must be the same in both.
The local password in `appsettings.json` is for your own computer only: never put a real one there.
