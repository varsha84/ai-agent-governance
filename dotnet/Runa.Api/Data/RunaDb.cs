using Microsoft.EntityFrameworkCore;

namespace Runa.Api.Data;

// The database. Each DbSet is one table.
public class RunaDb : DbContext
{
    public RunaDb(DbContextOptions<RunaDb> options) : base(options)
    {
    }

    public DbSet<Agent> Agents => Set<Agent>();
    public DbSet<Connector> Connectors => Set<Connector>();
    public DbSet<Evidence> EvidenceRows => Set<Evidence>();
    public DbSet<AgentEvent> AgentEvents => Set<AgentEvent>();
    public DbSet<ToolException> ToolExceptions => Set<ToolException>();
    public DbSet<PolicySetting> PolicySettings => Set<PolicySetting>();
    public DbSet<TestingSetting> TestingSettings => Set<TestingSetting>();
    public DbSet<ActionLevel> ActionLevels => Set<ActionLevel>();
    public DbSet<DirectoryImport> DirectoryImports => Set<DirectoryImport>();
    public DbSet<DirectoryPerson> DirectoryPersons => Set<DirectoryPerson>();
    public DbSet<AiActDecision> AiActDecisions => Set<AiActDecision>();
    public DbSet<UsageAction> UsageActions => Set<UsageAction>();
    public DbSet<UsageSession> UsageSessions => Set<UsageSession>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        // Tell EF Core which columns identify a row.
        model.Entity<Agent>().HasKey(row => row.Id);
        model.Entity<Connector>().HasKey(row => new { row.AgentId, row.Server });
        model.Entity<Evidence>().HasKey(row => row.Id);
        model.Entity<AgentEvent>().HasKey(row => row.Id);
        model.Entity<ToolException>().HasKey(row => row.Id);
        model.Entity<PolicySetting>().HasKey(row => row.Id);
        model.Entity<TestingSetting>().HasKey(row => row.Id);
        model.Entity<ActionLevel>().HasKey(row => row.Id);
        model.Entity<DirectoryImport>().HasKey(row => row.Id);
        model.Entity<DirectoryPerson>().HasKey(row => row.Id);
        model.Entity<AiActDecision>().HasKey(row => row.Id);
        model.Entity<UsageAction>().HasKey(row => new { row.AgentId, row.Kind, row.Name });
        model.Entity<UsageSession>().HasKey(row => new { row.AgentId, row.SessionId });
    }
}
