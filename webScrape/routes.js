import webScrapePlaywright from "../scripts/playwright.js";
import { readJson, readMetricsJson, writeJson, writeMetricJson } from "../scripts/fileUtil.js";
import { BASE_URL_TUMBLR } from "../constants.js";

/**
 * Structure of ContentSoFar
 * {
 *  <user>: {
 *              page: page,
 *              data: data
 *          }
 * }
 */
const contentSoFar = {}
var firstScroll = 4
if (process.env.NODE_ENV && process.env.NODE_ENV === 'production') firstScroll = 2

function reportHtmlHeader(req, username) {
    console.log(`Request from: 
    User-agent: ${req.get("User-Agent")}
    Origin:     ${req.get("Origin")}
    Referer:    ${req.get("Referer")}
    WebScraping for user: ${username}`)
}

function trackMetrics(username, postMetrics) {
    const pastMetrics = readMetricsJson(`${username}_metrics`);
    if (pastMetrics) {
        writeMetricJson(`${username}_metrics`, [...postMetrics, ...pastMetrics])
    } else {
        writeMetricJson(`${username}_metrics`, postMetrics)
    }
}

// TODO: ADD CONTENTSOFAR AS A SAVE FILE FOR PAGE HEIGHT
async function webScrape(username, maxScroll) {
    var postData, page;
    if (contentSoFar[username] && contentSoFar[username]["data"]) {
        const prevPage = contentSoFar[username]["page"]
        const prevData = contentSoFar[username]["data"]
        var {postData, page, newPostMetrics} = await webScrapePlaywright(`${BASE_URL_TUMBLR}/${username}`, maxScroll, prevData, prevPage)
    } else {
        postData = readJson(username)
        var {postData, page, newPostMetrics} = await webScrapePlaywright(`${BASE_URL_TUMBLR}/${username}`, maxScroll, postData)
        contentSoFar[username] = {} 
    }
    contentSoFar[username]["data"] = postData
    contentSoFar[username]["page"] = page
    writeJson(username, postData)
    trackMetrics(username, newPostMetrics)
    return contentSoFar
}

function webScarpeRoutes(app) {
    const webScrapeByTubmlrUser = async (req, res) => {
        const username = req.params.tumblrUsername
        const maxScrolls = req.params.maxScrolls
        reportHtmlHeader(req, username)
        await webScrape(username, maxScrolls)
        res.json(contentSoFar[username]["data"]);
    };

    const webScrapTumblrSlim = async (req, res) => {
        const username = req.params.tumblrUsername
        const maxScrolls = req.params.maxScrolls
        reportHtmlHeader(req, username)
        await webScrape(username, maxScrolls)
        let postData = contentSoFar[username]["data"]
        let data = []
        for (let post of postData) {
            let slimPost = {}
            let propList = ["title", "author","wordcount"]
            for (let prop of propList) {
                slimPost[prop] = post[prop]
            }
            slimPost[username + "-post-count"] = post["users"].filter(user => user === username).length
            if (Object.hasOwn(slimPost["wordcount"], username)){
                data.push(slimPost)
            }
        }
        writeJson(`${username}_slim`, data)
        res.json(data);
    }
    app.get("/api/webScrape/tumblr/:maxScrolls/:tumblrUsername", webScrapeByTubmlrUser);
    app.get("/api/webScrape/tumblr/:tumblrUsername", webScrapeByTubmlrUser);
    app.get("/api/:maxScrolls/:tumblrUsername", webScrapTumblrSlim); // WILL HAVE TO CHANGE IN PROD add ".webScrape/tumblr/:maxScrolls/:tumblrUsername"
    app.get("/api/:tumblrUsername", webScrapTumblrSlim); // WILL HAVE TO CHANGE IN PROD add ".webScrape/tumblr/:tumblrUsername"
} export default webScarpeRoutes