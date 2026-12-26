import XCTest

final class SignumUITests: XCTestCase {
    @MainActor
    func testStoreAndConfirmationWithoutStartingDownload() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU", "-signum.appearance", "dark"]
        app.launch()
        let store = app.descendants(matching: .any)["catalog.store"].firstMatch
        XCTAssertTrue(store.waitForExistence(timeout: 20))
        try capture("06-catalog-dark")
        store.tap()
        XCTAssertTrue(app.navigationBars["App Store"].waitForExistence(timeout: 5))
        try capture("07-search-dark")
        app.tabBars.firstMatch.buttons["Добавить"].tap()
        let input = app.descendants(matching: .any)["import.link"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText("https://example.org/demo.ipa")
        app.buttons["import.resolve"].tap()
        XCTAssertTrue(app.buttons["import.confirm"].waitForExistence(timeout: 5))
        let source = app.descendants(matching: .any)["import.source"].firstMatch
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        XCTAssertEqual(source.label, "Источник: example.org")
        try capture("08-confirm-dark")
        app.buttons["Отмена"].firstMatch.tap()
        XCTAssertTrue(app.buttons["import.confirm"].waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testMainSectionsAndInvalidLink() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU"]
        app.launch()
        let tabs = app.tabBars.firstMatch
        XCTAssertTrue(tabs.waitForExistence(timeout: 20))
        XCTAssertTrue(app.navigationBars["Каталог"].waitForExistence(timeout: 10))
        let card = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'catalog.card.'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        try capture("01-catalog")
        card.tap()
        XCTAssertTrue(app.navigationBars["Приложение"].waitForExistence(timeout: 5))
        try capture("09-card")
        tabs.buttons["Добавить"].tap()
        XCTAssertTrue(app.buttons["import.files"].waitForExistence(timeout: 5))
        try capture("02-import")
        let input = app.descendants(matching: .any)["import.link"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText("ftp://example.org/a.ipa")
        app.buttons["import.resolve"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
        app.alerts.firstMatch.buttons.firstMatch.tap()
        tabs.buttons["Медиатека"].tap()
        XCTAssertTrue(app.navigationBars["Медиатека"].waitForExistence(timeout: 5))
        try capture("03-library")
        tabs.buttons["Настройки"].tap()
        XCTAssertTrue(app.navigationBars["Настройки"].waitForExistence(timeout: 5))
        try capture("04-settings")
        app.buttons["settings.guide"].tap()
        XCTAssertTrue(app.navigationBars["Способы установки"].waitForExistence(timeout: 5))
        try capture("05-installation")
    }

    @MainActor
    func testTransferFromDesktopThroughConfirmationAndLibrary() throws {
        continueAfterFailure = false
        struct Fixture: Decodable { let link: String; let sha256: String }
        guard let url = Bundle(for: Self.self).url(forResource: "TransferFixture", withExtension: "json") else {
            throw XCTSkip("Этот сценарий запускает тестовый сервер в GitHub Actions.")
        }
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU", "-signum.appearance", "light"]
        app.launch()
        let add = app.tabBars.firstMatch.buttons["Добавить"]
        XCTAssertTrue(add.waitForExistence(timeout: 20))
        add.tap()
        let input = app.descendants(matching: .any)["import.link"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText(fixture.link)
        app.buttons["import.resolve"].tap()
        let confirm = app.buttons["import.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 6))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["Медиатека"].waitForExistence(timeout: 10))
        let ready = app.descendants(matching: .any)["library.job.ready"].firstMatch
        XCTAssertTrue(ready.waitForExistence(timeout: 30))
        try capture("10-downloaded")
        ready.tap()
        XCTAssertTrue(app.navigationBars["Сведения об IPA"].waitForExistence(timeout: 6))
        try capture("11-metadata")
        let hash = app.descendants(matching: .any)["library.sha256"].firstMatch
        if !hash.exists { app.swipeUp() }
        XCTAssertTrue(hash.waitForExistence(timeout: 5))
        XCTAssertEqual(hash.label, fixture.sha256)
    }

    @MainActor
    private func capture(_ name: String) throws {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
