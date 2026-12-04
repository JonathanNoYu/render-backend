import { BASE_URL_TUMBLR, PAGE_KEYPRESS_TIMEOUT_MS, TUMBLR_DATE_CLASS_NAME } from "../constants.js";
import { chromium } from "playwright";
import * as cheerio from 'cheerio';
import { PAGE_CONTENT_TIMEOUT_MS } from "../constants.js";
import { weekdayToDate, checkYearOrAddYear, compareDates, msToTime, msToSec } from "./dataeUtils.js";
import e from "cors";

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
 * Sorts an Array of objects by the "dates" property. Assumes the order should be chronological with the most recent 
 * object/post being the first in the array.
 * 
 * @param {Array<Object>} postData 
 * @returns Array<Object> sorted version of the given array of objects using "dates" property.
 */
function sortPostData(postData) {
    return postData.sort((a, b) => {
        let aDates = a["dates"]
        let bDates = b["dates"]
        let maxFromA = aDates.sort(compareDates)[0] 
        let maxFromB = bDates.sort(compareDates)[0]
        if (maxFromA && maxFromB) return compareDates(maxFromA, maxFromB)
        if (maxFromA) return -1
        if (maxFromB) return 1
        return 0
    })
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
    let newPostMetrics = [], totalUniqueTitle = postData.length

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
    }
    const finalState = await getPageState(page);

    postData = consolidateOrRemove(postData);

    console.log("\n========== SCRAPE SUMMARY ==========");
    console.log(`URL: ${url}`);
    console.log(`Total unique posts: ${postData.length}`);
    console.log(`Total explicit wait time: ${msToSec(totalWaitMS)} seconds`);
    console.log(`Final screen height: ${finalState.height}px`);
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

/**
 * Given an Array of Objects (assuming postData from processTumblrPage(html)) consolidates or removes duplicates of the same object
 * based on the title property of each object. Will return a sorted version of the consolidated Array
 * 
 * @param {Array<Object>} arrOfObj 
 * @returns Array<Object> - each object is unique and has the combined data of any post with the same title.
 */
function consolidateOrRemove(arrOfObj) {
    let resArr = []
    for (const obj of arrOfObj) {
        let notInArr = true
        // Check Array
        for (const resObj of resArr) {
            if (resObj["title"] === obj["title"]) {
                // Check if a duplicate of this is not already in the loop add
                // postInfo would be if post is reblogged or posted by someone
                if(!resObj["postInfo"].includes(obj["postInfo"][1]) && obj["postInfo"]?.length > 0) {
                    resObj["links"] = [...resObj["links"], ...obj["links"].slice(1)]
                    resObj["dates"] = [...resObj["dates"], ...obj["dates"].slice(1)]
                    resObj["postInfo"] = [...resObj["postInfo"], ...obj["postInfo"].slice(1)]
                    resObj["bodys"] = [...resObj["bodys"], ...obj["bodys"]]
                    resObj["users"] = [...resObj["users"], ...obj["users"]]
                }
                notInArr = false;
            }
        }
        if (notInArr) {
            resArr.push(obj)
        }
    }
    resArr = addWordCount(resArr)
    return sortPostData(resArr)
}

/**
 * Removes the property "wordcount" from an array of objects
 * 
 * @param {Array<Object>} postData 
 * @returns Array<Object> postData without the property "wordcount"
 */
function removeWordCount(postData) {
    if (postData) {
        postData = postData.map((post, _i) => {
        const wc = post["wordcount"]
        for (let keys of Object.keys(wc)) {
            wc[keys] = 0; 
        }
        return post
    })
    }
    return postData
}

/**
 * Adding this so backend show the wordcount but only if ran not in prod.
 * So the free tier render does not use more ram than it needs to.
 * 
 * @param {Array<Object>} postData - array of objects that includes all the post data from a tumblr post (from processTumlbrPage)
 * @returns Array<Object> postData with word count added as an property postData["wordcount"]
 */
function addWordCount(postData) {
    postData = postData.map((post, _i) => {
        const postBody = post["bodys"]
        const users = post["users"] 
        const newUsers = post["wordcount"]
        if (postBody.length < users.length) return post;
        users.map((u, __i) =>{
            let bodyCount = postBody[__i].split(" ").filter(word => word !== "").length
            newUsers[u] = newUsers[u] ? newUsers[u] + bodyCount : bodyCount
        })
        return post
    })
    return postData
}

/**
 * Processes a tumblr page based on The Officer Academy FE rp group. Takes in a string of html to process
 * 
 * @param {String} html - html from a tumblr page i.e. https://www.tumblr.com/<username here>
 * @returns Array<Object> - an Array of posts with each entry being an object with properties include
 *  id, title, wordcount, subtitle, author, postInfo, dates, links, users, body (as of 2/9/2026)
 */
function processTumblrPage(html) {
    const $ = cheerio.load(html);
    let allPosts = []
    const allPostsOnPage = $('article.FtjPK'); // article.FtjPK r0etU
    // Check p.F2bKK to check if a post is pinned. If it is ignore it.
    const pinned = allPostsOnPage.find(".F2bKK").length
    allPostsOnPage.each((_i, articleEl) => {
        if (_i >= pinned) { 
            const post = $(articleEl).find(".Qb2zX") // all users + posts
            // const tags = $(el).find("div.mwjNz") // tags
            post.each((__i, el) => {
                let author = "";
                let id;
                let users = []
                const postBody = []
                const postDates = []
                const jsDates = []
                const postLinks = []
                // LINKS CAN ALSO BE FOUND VIA find('[aria-label]') and find the elements with rel = "bookmark"
                // DATES CAN ALSO BE FOUND VIA find('[aria-label]') with label starting with posted or reblogged
                let dates = $(el).find('.f1x2m') 
                const usersInPost = $(el).find(".BSUG4")  
                const posts = $(el).find(".GzjsW")
                let links = $(el).find(".gg65T")    
                const titleInfo = [] // [title, subtitle]
                // IMPORTANT THIS WILL MESS WITH WORDCOUNT IF YOU INCREASE OR DECREASE USERS
                usersInPost.each((___i, userEl) => { // username
                    const userString = $(userEl).text();
                    if (___i === 0) { 
                        author = userString 
                    } else if (userString !== "" && !userString.includes('@')) {
                        users.push(userString)
                    } 
                })
                if (author === "" && users.length > 0) author = users.shift()
                // use .IxFyd for asked: <text> or answered: <text>
                posts.each((___i, postEl) => { // post content
                    if (___i === 0) { // includes title and subtitles 
                        $(postEl).find(".k31gt").each((___i, titleEl) => {
                            titleInfo.push($(titleEl).text())          // Gets title then sub-title
                        })
                    } else {
                        postBody.push($(postEl).text())
                    }
                })
                if (author.includes("asked:")) {
                    dates = $(articleEl).find('.f1x2m')
                    links = $(articleEl).find('.mYcfU .YgsXo')
                }
                dates.each((___i, datesEl) => {
                    let dateElement = $(datesEl);

                    // Tumblr may put the date in different attributes depending on
                    // the post layout or type.
                    let dateInfo =
                        dateElement.attr("datetime") ||
                        dateElement.attr("aria-label") ||
                        dateElement.attr("title") ||
                        dateElement.text().trim();

                    if (!dateInfo) return;

                    let removedOrdinals = dateInfo.replace(
                        /(\d+)(?:st|nd|rd|th)\b/,
                        "$1"
                    );

                    let date = new Date(Date.parse(removedOrdinals));

                    if (isNaN(date.getTime())) {
                        [date, dateInfo] = weekdayToDate(removedOrdinals);
                    }

                    if (!dateInfo.match(/\b\d{4}\b/)) {
                        [date, dateInfo] = checkYearOrAddYear(date, removedOrdinals);
                    }

                    if (date && !isNaN(new Date(date).getTime())) {
                        postDates.push(dateInfo);
                        jsDates.push(date);
                    }
                });
                links.each((___i, linksEl) => { // links for each post
                    postLinks.push(BASE_URL_TUMBLR + $(linksEl).attr('href'))
                })
                if (postLinks && postLinks.length > 0) id = postLinks[0].replace(/\D/g, "")
                allPosts.push({id:id, title:titleInfo[0], wordcount:{}, subtitle: titleInfo[1], author:author, 
                                postInfo:postDates, dates:jsDates, links:postLinks, users:users, bodys:postBody})
            })
        }
    })
    return allPosts
}
export default webScrapePlaywright