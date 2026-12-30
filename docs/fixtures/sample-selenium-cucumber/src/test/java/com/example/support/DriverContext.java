package com.example.support;

import io.cucumber.java.After;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.chrome.ChromeDriver;

/** One WebDriver per scenario, shared with step classes through PicoContainer injection. */
public class DriverContext {

    private WebDriver driver;

    public WebDriver getDriver() {
        if (driver == null) {
            driver = new ChromeDriver();
        }
        return driver;
    }

    @After
    public void quit() {
        if (driver != null) {
            driver.quit();
            driver = null;
        }
    }
}
