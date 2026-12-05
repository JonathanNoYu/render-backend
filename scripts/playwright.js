import { PAGE_KEYPRESS_TIMEOUT_MS, PAGE_CONTENT_TIMEOUT_MS } from "../constants.js";
import { chromium } from "playwright";
import { msToTime, msToSec } from "./dataeUtils.js";
import { addWordCount, consolidateOrRemove, processTumblrPage, removeWordCount } from "./postDataUtils.js";

/**
 * Given a min and max number returns a random integer inclusive of the min and max numbers.
 * 
 * @param {Number} min 
 * @param {Number} max 
 * @returns Number between min and max (inclusive)
 */
function randomIntFromInterval(min, max) {
  return Math.floor(Math.random() * (max - min + 1) + min);
}

/**
 * Given a string url createse a playwright headless browser and returns a page at that url.
 * 
 * @param {String} url - string version of a url to get the playwright page of.
 * @returns Playwright page object. 
 */
async function createPage(url) {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        viewport: { width: randomIntFromInterval(1700, 1920), height: randomIntFromInterval(800, 1080)}
    })
    let page = await context.newPage();
    page.on('close', _ => {
        browser.close()
    });
    await page.addStyleTag({ content: `html { scroll-behavior: initial !important; } 
                                    *,
                                    *::before,
                                    *::after {
                                    transition: none !important;
                                    animation: none !important;
                                    }`});
    // Intercept all requests
    await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        // Block heavy, non-essential assets
        if (type === 'image' || type === 'font' || type === 'media') {
            return route.abort();
        }
        // Allow everything else (HTML, JS, XHR, fetch, etc.)
        return route.continue();
        });
    console.log("Going to website " + url)
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return page
}

/**
 * Given a url returns an array of objects of tumblr posts and playwright page of the website 
 * 
 * @param {String} url 
 * @param {Number} scrollMax 
 * @param {Array<Object>} prevData 
 * @param {Playwright page} page
 * @returns {Array<Object>, Playwright page, Array<Number>[3]} {postData, page} 
 */
async function webScrapePlaywright(url, scrollMax = 200, prevData, page) {
    if (!page) {
        page = await createPage(url);
    }
    let html;
    let postData
    if (!prevData) {
        html = await page.content();
        postData = processTumblrPage(html);
    } else {
        postData = removeWordCount(prevData);
    }
     
    // Tracking metrics
    let scrollcount = 0, totalWaitMS = 0, waitSinceLastNewPostMS = 0, pastSteps = 0, bottomCount = 0
    let finalheight = 0,newPostMetrics = [], totalUniqueTitle = postData.length

    const initialState = await getPageState(page);
    let pastHeight = initialState.viewHeight

    while (scrollcount < scrollMax) {
        // Time spent in the randomized scroll function.
        let waitedMS = await machineScroll(page);
        scrollcount++;
        let paddedScrollCount = String(scrollcount).padStart(String(scrollMax).length, '_');

        totalWaitMS += waitedMS;
        waitSinceLastNewPostMS += waitedMS;

        html = await page.content();
        let newPostData = processTumblrPage(html);
        postData = consolidateOrRemove([...postData, ...newPostData])
        const addedPosts = postData.length - totalUniqueTitle

        const state = await getPageState(page);

        console.log(
            `Scrolled & Waited ${msToSec(waitedMS)}s` +
            ` | Step:${paddedScrollCount}/${scrollMax}` +
            ` | Visible articles:${state.postCount}` +
            ` | Total unique titles:${totalUniqueTitle}` +
            ` | Total wait:${msToTime(totalWaitMS)}s` +
            ` | View H:${state.viewHeight}px` +
            ` | root H:${state.height}px` +
            ` | ${url}`
        );

        if (addedPosts > 0) {
            let heightChange = state.viewHeight - pastHeight
            let stepChange = scrollcount - pastSteps
            let waitSincePrevSecondsString = msToSec(waitSinceLastNewPostMS)
            newPostMetrics.unshift(
                {
                    newPosts : addedPosts,
                    totalSecWaited : waitSincePrevSecondsString,
                    stepChange: stepChange,
                    heightChange : heightChange,
                    timeStamp: new Date(Date.now()).toLocaleString()
                })

            // Reset the timer for the next discovery.
            waitSinceLastNewPostMS = 0;
            pastHeight = state.viewHeight
            pastSteps = scrollcount
            totalUniqueTitle = postData.length
            console.log(
                `NEW POSTS FOUND: ${addedPosts}` +
                ` | Since prev: ${waitSincePrevSecondsString}s` + 
                ` | Steps: ${stepChange}` +
                ` | Total Unique Titles:${totalUniqueTitle}` +
                ` | Height diff: ${heightChange}px` +
                ` | Root Height:${state.height}px` +
                ` | ${url}`
                
            );
        }

        if (state.atBottom) {
            bottomCount++;
        } else {
            bottomCount = 0
        }

        if (bottomCount >= 5) {
            console.log(`Reached bottom with no new posts. Stopping on ${url}.`);
            await page.reload()
            break;
        }
        if (state.height > finalheight) finalheight = state.height
    }

    postData = consolidateOrRemove(postData);
    postData = addWordCount(postData); // Add wordcount at the very end
    console.log("\n========== SCRAPE SUMMARY ==========");
    console.log(`URL: ${url}`);
    console.log(`Total unique posts: ${postData.length}`);
    console.log(`Total explicit wait time: ${msToSec(totalWaitMS)} seconds`);
    console.log(`Final screen height: ${finalheight}px`);
    console.log("====================================\n");

    return {
        postData,
        page,
        newPostMetrics
    };
}

/**
 * Gets height, rendered posts count and atBottom boolean for a tumblr page.
 * 
 * @param {Playwright page} page playwright page data. 
 * @returns {height, postCount, atBottom} 
 *  height is the height in pixels of the page
 *  postCount is the # of rendered Posts
 *  atBottom is true if the page is at the bottom
 */
async function getPageState(page) {
    return page.evaluate(() => {
        const root = document.getElementById("root");

        const height = Math.max(
            document.documentElement.scrollHeight,
            document.body ? document.body.scrollHeight : 0,
            root ? root.scrollHeight : 0
        );
        const viewHeight = window.scrollY + window.screen.height;

        return {
            height,
            viewHeight,
            postCount: document.querySelectorAll("article.FtjPK").length,
            atBottom: window.scrollY + window.innerHeight >= height - 4
        };
    });
}

/**
 * Given a Playwright page scrolls by using window.scrollBy method.
 * 
 * @param {Playwright page} page 
 * @returns {Int} waitMS, total waited time in milliseconds
 */
async function humanScroll(page) {
    await page.evaluate(() => {
        // From the same file...
        function randomIntFromInterval(min, max) {
            return Math.floor(Math.random() * (max - min + 1) + min);
        }
        const step = randomIntFromInterval(500, 1500);
        window.scrollTo(0, document.body.scrollHeight);

        window.scrollBy({
            top: step,
            left: 0,
            behavior: "instant"
        });
        return step
    });
    let randomPercent = 1 + (randomIntFromInterval(0, 10) / 10) // 1.0 to 2.0
    let waitMS = PAGE_CONTENT_TIMEOUT_MS * randomPercent // 1 sec to 2 sec
    await page.waitForTimeout(waitMS);
    return waitMS
}

/**
 * Given a Playwright page scrolls by using window.scrollBy method.
 * 
 * @param {Playwright page} page 
 * @returns {Int} waitMS, total waited time in milliseconds
 */
async function machineScroll(page) {
    await page.evaluate(() => {
        // From the same file...
        function randomIntFromInterval(min, max) {
            return Math.floor(Math.random() * (max - min + 1) + min);
        }
        const step = randomIntFromInterval(1000, 1500);
        window.scrollTo(0, document.body.scrollHeight);

        window.scrollBy({
            top: step,
            left: 0,
            behavior: "instant"
        });
        return step
    });
    let waitMS = PAGE_KEYPRESS_TIMEOUT_MS
    await page.waitForTimeout(waitMS);
    return waitMS
}

export default webScrapePlaywright