import XCTest

final class SignumUITests: XCTestCase {
    @MainActor
    func testMainSectionsAndInvalidLink() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ru)", "-AppleLocale", "ru_RU"]
        app.launch()
        let tabs = app.tabBars.firstMatch
        XCTAssertTrue(tabs.waitForExistence(timeout: 20))
        XCTAssertTrue(app.navigationBars["Каталог"].waitForExistence(timeout: 10))
        try capture("01-catalog")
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
