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
    private func capture(_ name: String) throws {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
