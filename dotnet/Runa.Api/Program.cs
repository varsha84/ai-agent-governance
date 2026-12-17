using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runa.Api;
using Runa.Api.Data;
using Runa.Api.Services;

var builder = WebApplication.CreateBuilder(args);

// 1. Connect to the database.
string? connectionString = builder.Configuration.GetConnectionString("Runa");
builder.Services.AddDbContext<RunaDb>(options => options.UseNpgsql(connectionString));

// 2. Register our services, so the endpoints below can use them.
builder.Services.AddScoped<AgentListService>();
builder.Services.AddScoped<AgentHistoryService>();

// 3. The screens expect names like "owner_name", not "OwnerName".
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower;
});

var app = builder.Build();

// 4. Ask for the dashboard password on every request.
string password = app.Configuration["DashboardPassword"] ?? "";

app.Use(async (context, next) =>
{
    if (BasicAuth.IsAllowed(context.Request, password))
    {
        await next(context);
        return;
    }

    context.Response.StatusCode = 401;
    context.Response.Headers.WWWAuthenticate = "Basic realm=\"Runa\"";
});

// 5. The endpoints.

// The list of agents (Overview, Agents and Lifecycle tabs).
app.MapGet("/v1/agents", async (HttpRequest request, AgentListService service) =>
{
    string? value = request.Query["include_fixtures"];
    bool includeSamples = value != "0" && value != "false";

    var response = await service.GetAgentList(includeSamples);
    return Results.Ok(response);
});

// What one agent did (agent page).
app.MapGet("/v1/agents/{id}/runs", async (string id, string? limit, AgentHistoryService service) =>
{
    var runs = await service.GetRuns(id, limit);

    if (runs == null)
    {
        return Results.NotFound(new { error = "Agent not found" });
    }

    return Results.Ok(new { runs });
});

// The history of policy results for one agent (agent page).
app.MapGet("/v1/agents/{id}/evidence", async (string id, AgentHistoryService service) =>
{
    var evidence = await service.GetEvidence(id);

    if (evidence == null)
    {
        return Results.NotFound(new { error = "Agent not found" });
    }

    return Results.Ok(new { evidence });
});

app.Run();
