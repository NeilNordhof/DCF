using System.Security.Claims;
using System.Text.Json;
using DCF.Api.Controllers;
using DCF.Api.Models;
using DCF.Api.Services;
using DCF.Data;
using DCF.Data.Entities;
using DCF.Data.Models;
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
    private const string OldUrl = "https://example.test/old";
    private const string NewUrl = "https://example.test/new";

    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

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

    // A season under way, so that it has room for a date that has passed and one that has not.
    private static SeasonEntity NewRunningSeason()
    {
        return new SeasonEntity
        {
            Id = Guid.NewGuid(),
            Year = Today.Year,
            StartDate = Today.AddDays(-30),
            EndDate = Today.AddDays(30)
        };
    }

    private static ShowEntity NewShow(SeasonEntity season, DateOnly date)
    {
        return new ShowEntity
        {
            Id = Guid.NewGuid(),
            Name = "Opener",
            Url = OldUrl,
            Date = date,
            SeasonId = season.Id
        };
    }

    private static CreateShowRequest NewShowRequest(string name, DateOnly date)
    {
        return new CreateShowRequest(name, OldUrl, date, null, null, "ET", false, null, null, null, [], []);
    }

    private static UpdateShowRequest EditShowRequest(string name, DateOnly date)
    {
        return new UpdateShowRequest(name, NewUrl, date, null, null, "ET", false, null, null, null, [], []);
    }

    private List<ShowEntity> SavedShows()
    {
        using var db = CreateDb();

        return db.Shows.ToList();
    }

    private static string OutsideSeasonMessage(SeasonEntity season)
    {
        return $"Show date must be within the season range ({season.StartDate}–{season.EndDate}).";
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

    private static void AssertBadRequest(IActionResult result, string message)
    {
        var badRequest = Assert.IsType<BadRequestObjectResult>(result);

        Assert.Equal(JsonSerializer.Serialize(new { error = message }), JsonSerializer.Serialize(badRequest.Value));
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
    [InlineData("Blue Devils ")]
    [InlineData("  blue devils")]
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
    [InlineData(" Blue Devils ")]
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

    [Fact]
    public async Task CreateCorps_NameTakenByACorpsStoredWithSpaces_ReturnsConflict()
    {
        await SeedAsync(NewCorps("Blue Devils "));

        using var db = CreateDb();

        var result = await CreateController(db).CreateCorps(new CreateCorpsRequest("Blue Devils"));

        AssertConflict(result, "A corps named Blue Devils already exists.");
        Assert.Equal(["Blue Devils "], CorpsNames());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task CreateCorps_BlankName_ReturnsBadRequest(string name)
    {
        using var db = CreateDb();

        var result = await CreateController(db).CreateCorps(new CreateCorpsRequest(name));

        AssertBadRequest(result, "Corps name cannot be blank.");
        Assert.Empty(CorpsNames());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task RenameCorps_BlankName_ReturnsBadRequest(string name)
    {
        var blueDevils = NewCorps("Blue Devils");

        await SeedAsync(blueDevils);

        using var db = CreateDb();

        var result = await CreateController(db).RenameCorps(blueDevils.Id, new RenameCorpsRequest(name));

        AssertBadRequest(result, "Corps name cannot be blank.");
        Assert.Equal(["Blue Devils"], CorpsNames());
    }

    [Fact]
    public async Task CreateCorps_SpacesAroundTheName_AreTrimmed()
    {
        using var db = CreateDb();

        var result = await CreateController(db).CreateCorps(new CreateCorpsRequest("  Blue Devils "));

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Equal("Blue Devils", Assert.IsType<CorpsSummary>(ok.Value).Name);
        Assert.Equal(["Blue Devils"], CorpsNames());
    }

    // The second case saves a name again that was stored before names were trimmed.
    [Theory]
    [InlineData("Cavaliers", " Blue Knights ", "Blue Knights")]
    [InlineData("Blue Devils ", "Blue Devils ", "Blue Devils")]
    public async Task RenameCorps_SpacesAroundTheName_AreTrimmed(string storedName, string newName, string savedName)
    {
        var corps = NewCorps(storedName);

        await SeedAsync(corps);

        using var db = CreateDb();

        var result = await CreateController(db).RenameCorps(corps.Id, new RenameCorpsRequest(newName));

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Equal(savedName, Assert.IsType<CorpsSummary>(ok.Value).Name);
        Assert.Equal([savedName], CorpsNames());
    }

    [Theory]
    [InlineData(-31)]
    [InlineData(31)]
    public async Task CreateShow_DateOutsideTheSeason_ReturnsBadRequest(int daysFromToday)
    {
        var season = NewRunningSeason();

        await SeedAsync(season);

        using var db = CreateDb();

        var result = await CreateController(db).CreateShow(season.Id, NewShowRequest("Opener", Today.AddDays(daysFromToday)));

        AssertBadRequest(result, OutsideSeasonMessage(season));
        Assert.Empty(SavedShows());
    }

    [Fact]
    public async Task CreateShow_DateInThePast_ReturnsBadRequest()
    {
        var season = NewRunningSeason();

        await SeedAsync(season);

        using var db = CreateDb();

        var result = await CreateController(db).CreateShow(season.Id, NewShowRequest("Opener", Today.AddDays(-10)));

        AssertBadRequest(result, "Show date cannot be in the past.");
        Assert.Empty(SavedShows());
    }

    [Fact]
    public async Task CreateShow_UnknownSeason_ReturnsBadRequest()
    {
        using var db = CreateDb();

        var result = await CreateController(db).CreateShow(Guid.NewGuid(), NewShowRequest("Opener", Today.AddDays(10)));

        AssertBadRequest(result, "Season not found.");
        Assert.Empty(SavedShows());
    }

    // EF reports some database failures as InvalidOperationException, which is not the caller's fault.
    [Fact]
    public async Task CreateShow_SaveFails_IsNotReportedAsABadRequest()
    {
        var season = NewRunningSeason();

        await SeedAsync(season);

        var failingSave = new RejectedSave(() => throw new InvalidOperationException("The database is unavailable."));

        using var db = CreateDb(failingSave);

        var controller = CreateController(db);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => controller.CreateShow(season.Id, NewShowRequest("Opener", Today.AddDays(10))));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task CreateShow_BlankName_ReturnsBadRequest(string name)
    {
        var season = NewRunningSeason();

        await SeedAsync(season);

        using var db = CreateDb();

        var result = await CreateController(db).CreateShow(season.Id, NewShowRequest(name, Today.AddDays(10)));

        AssertBadRequest(result, "Show name cannot be blank.");
        Assert.Empty(SavedShows());
    }

    [Fact]
    public async Task CreateShow_SpacesAroundTheName_AreTrimmed()
    {
        var season = NewRunningSeason();

        await SeedAsync(season);

        using var db = CreateDb();

        var result = await CreateController(db).CreateShow(season.Id, NewShowRequest(" Opener ", Today.AddDays(10)));

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Equal("Opener", Assert.IsType<ShowBrief>(ok.Value).Name);
        Assert.Equal("Opener", Assert.Single(SavedShows()).Name);
    }

    [Theory]
    [InlineData(-31)]
    [InlineData(31)]
    public async Task UpdateShow_DateMovedOutsideTheSeason_ReturnsBadRequest(int daysFromToday)
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(10));

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest("Opener", Today.AddDays(daysFromToday)));

        AssertBadRequest(result, OutsideSeasonMessage(season));

        var saved = Assert.Single(SavedShows());
        Assert.Equal(Today.AddDays(10), saved.Date);
        Assert.Equal(OldUrl, saved.Url);
    }

    [Fact]
    public async Task UpdateShow_DateMovedIntoThePast_ReturnsBadRequest()
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(10));

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest("Opener", Today.AddDays(-10)));

        AssertBadRequest(result, "Show date cannot be in the past.");

        var saved = Assert.Single(SavedShows());
        Assert.Equal(Today.AddDays(10), saved.Date);
        Assert.Equal(OldUrl, saved.Url);
    }

    [Fact]
    public async Task UpdateShow_DateMovedWithinTheSeason_IsSaved()
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(10));

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest("Opener", Today.AddDays(20)));

        Assert.IsType<NoContentResult>(result);
        Assert.Equal(Today.AddDays(20), Assert.Single(SavedShows()).Date);
    }

    // A past show keeps its date, so its recap URL can still be fixed after a failed scrape. The other
    // two cases are shows left outside the season by a later change to the season's dates.
    [Theory]
    [InlineData(-10)]
    [InlineData(-45)]
    [InlineData(45)]
    public async Task UpdateShow_DateUnchanged_IsSaved(int daysFromToday)
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(daysFromToday));
        show.ScrapeStatus = ScrapeStatus.Failed;

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest("Opener", show.Date));

        Assert.IsType<NoContentResult>(result);
        Assert.Equal(NewUrl, Assert.Single(SavedShows()).Url);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task UpdateShow_BlankName_ReturnsBadRequest(string name)
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(10));

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest(name, show.Date));

        AssertBadRequest(result, "Show name cannot be blank.");

        var saved = Assert.Single(SavedShows());
        Assert.Equal("Opener", saved.Name);
        Assert.Equal(OldUrl, saved.Url);
    }

    [Fact]
    public async Task UpdateShow_SpacesAroundTheName_AreTrimmed()
    {
        var season = NewRunningSeason();
        var show = NewShow(season, Today.AddDays(10));

        await SeedAsync(season, show);

        using var db = CreateDb();

        var result = await CreateController(db).UpdateShow(show.Id, EditShowRequest(" Finals ", show.Date));

        Assert.IsType<NoContentResult>(result);
        Assert.Equal("Finals", Assert.Single(SavedShows()).Name);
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
