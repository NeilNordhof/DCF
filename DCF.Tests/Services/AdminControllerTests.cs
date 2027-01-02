using System.Security.Claims;
using System.Text.Json;
using DCF.Api.Controllers;
using DCF.Api.Models;
using DCF.Api.Services;
using DCF.Data;
using DCF.Data.Entities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;
using Xunit;

namespace DCF.Tests.Services;

public class AdminControllerTests
{
    private const string AdminSub = "auth0|admin";

    private readonly string _databaseName = Guid.NewGuid().ToString();
    private readonly InMemoryDatabaseRoot _databaseRoot = new();

    public AdminControllerTests()
    {
        using var db = CreateDb();

        db.Users.Add(new UserEntity
        {
            Id = Guid.NewGuid(),
            Auth0Sub = AdminSub,
            Email = "admin@example.com",
            DisplayName = "Admin",
            IsAdmin = true
        });
        db.SaveChanges();
    }

    private DcfDbContext CreateDb(params IInterceptor[] interceptors)
    {
        var options = new DbContextOptionsBuilder<DcfDbContext>()
            .UseInMemoryDatabase(_databaseName, _databaseRoot)
            .AddInterceptors(interceptors)
            .Options;

        return new DcfDbContext(options);
    }

    private async Task SeedAsync(params object[] rows)
    {
        using var db = CreateDb();
        db.AddRange(rows);

        await db.SaveChangesAsync();
    }

    private List<string> CorpsNames()
    {
        using var db = CreateDb();

        return db.Corps.Select(c => c.Name).AsEnumerable().Order(StringComparer.Ordinal).ToList();
    }

    private static SeasonEntity NewSeason(int year)
    {
        return new SeasonEntity
        {
            Id = Guid.NewGuid(),
            Year = year,
            StartDate = new DateOnly(year, 6, 1),
            EndDate = new DateOnly(year, 8, 12)
        };
    }

    private static CorpsEntity NewCorps(string name)
    {
        return new CorpsEntity { Id = Guid.NewGuid(), Name = name };
    }

    private static CreateSeasonRequest SeasonRequest(int year)
    {
        return new CreateSeasonRequest(year, new DateOnly(year, 6, 1), new DateOnly(year, 8, 12));
    }

    private static AdminController CreateController(DcfDbContext db)
    {
        var service = new AdminService(db, null!, null!, new NoOpSeasonStatus(), null!);
        var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, AdminSub)], "Test");

        return new AdminController(service, null!)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            }
        };
    }

    private static void AssertConflict(IActionResult result, string message)
    {
        var conflict = Assert.IsType<ConflictObjectResult>(result);

        Assert.Equal($$"""{"error":"{{message}}"}""", JsonSerializer.Serialize(conflict.Value));
    }

    [Fact]
    public async Task CreateSeason_YearTaken_ReturnsConflict()
    {
        await SeedAsync(NewSeason(2027));

        using var db = CreateDb();

        var result = await CreateController(db).CreateSeason(SeasonRequest(2027));

        AssertConflict(result, "Season 2027 already exists.");
        Assert.Single(db.Seasons.AsNoTracking());
    }

    [Theory]
    [InlineData("Blue Devils")]
    [InlineData("blue devils")]
    public async Task CreateCorps_NameTaken_ReturnsConflict(string name)
    {
        await SeedAsync(NewCorps("Blue Devils"));

        using var db = CreateDb();

        var result = await CreateController(db).CreateCorps(new CreateCorpsRequest(name));

        AssertConflict(result, "A corps named Blue Devils already exists.");
        Assert.Equal(["Blue Devils"], CorpsNames());
    }

    [Theory]
    [InlineData("Blue Devils")]
    [InlineData("BLUE DEVILS")]
    public async Task RenameCorps_NameTakenByAnotherCorps_ReturnsConflict(string name)
    {
        var cavaliers = NewCorps("Cavaliers");

        await SeedAsync(NewCorps("Blue Devils"), cavaliers);

        using var db = CreateDb();

        var result = await CreateController(db).RenameCorps(cavaliers.Id, new RenameCorpsRequest(name));

        AssertConflict(result, "A corps named Blue Devils already exists.");
        Assert.Equal(["Blue Devils", "Cavaliers"], CorpsNames());
    }

    // The last case is a pair saved before names were compared without case: leaving one as it is must still work.
    [Theory]
    [InlineData("Cavaliers", "Blue Devils")]
    [InlineData("Cavaliers", "BLUE DEVILS")]
    [InlineData("blue devils", "Blue Devils")]
    public async Task RenameCorps_ToItsOwnName_ReturnsOk(string otherName, string newName)
    {
        var blueDevils = NewCorps("Blue Devils");

        await SeedAsync(blueDevils, NewCorps(otherName));

        using var db = CreateDb();

        var result = await CreateController(db).RenameCorps(blueDevils.Id, new RenameCorpsRequest(newName));

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Equal(newName, Assert.IsType<CorpsSummary>(ok.Value).Name);
        Assert.Contains(newName, CorpsNames());
    }

    [Fact]
    public async Task CreateSeason_YearTakenAfterTheCheck_ReturnsConflict()
    {
        var concurrentRequest = new RejectedSave(() => SeedAsync(NewSeason(2027)));

        using var db = CreateDb(concurrentRequest);

        var result = await CreateController(db).CreateSeason(SeasonRequest(2027));

        AssertConflict(result, "Season 2027 already exists.");
    }

    [Fact]
    public async Task CreateCorps_NameTakenAfterTheCheck_ReturnsConflict()
    {
        var concurrentRequest = new RejectedSave(() => SeedAsync(NewCorps("Blue Devils")));

        using var db = CreateDb(concurrentRequest);

        var result = await CreateController(db).CreateCorps(new CreateCorpsRequest("Blue Devils"));

        AssertConflict(result, "A corps named Blue Devils already exists.");
    }

    [Fact]
    public async Task RenameCorps_NameTakenAfterTheCheck_ReturnsConflict()
    {
        var cavaliers = NewCorps("Cavaliers");

        await SeedAsync(cavaliers);

        var concurrentRequest = new RejectedSave(() => SeedAsync(NewCorps("Blue Devils")));

        using var db = CreateDb(concurrentRequest);

        var result = await CreateController(db).RenameCorps(cavaliers.Id, new RenameCorpsRequest("Blue Devils"));

        AssertConflict(result, "A corps named Blue Devils already exists.");
    }

    [Fact]
    public async Task CreateCorps_SaveFailsForAnotherReason_IsNotReportedAsAClash()
    {
        var failingSave = new RejectedSave(() => Task.CompletedTask);

        using var db = CreateDb(failingSave);

        var controller = CreateController(db);

        await Assert.ThrowsAsync<DbUpdateException>(() => controller.CreateCorps(new CreateCorpsRequest("Blue Devils")));
    }

    private class NoOpSeasonStatus : ISeasonStatusService
    {
        public void ScheduleSeason(SeasonEntity season)
        {
        }
    }

    // InMemory does not enforce unique indexes, so this plays the database: it lets another request
    // finish first, after this one has done its checks, and then rejects this one's save.
    private class RejectedSave(Func<Task> otherRequest) : SaveChangesInterceptor
    {
        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            await otherRequest();

            throw new DbUpdateException("Rejected by the database.");
        }
    }
}
