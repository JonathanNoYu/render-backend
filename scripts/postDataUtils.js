import * as cheerio from "cheerio";
import { BASE_URL_TUMBLR } from "../constants.js";
import {PAGE_CONTENT_TIMEOUT_MS} from "../constants.js"
import { checkYearOrAddYear, compareDates, weekdayToDate } from "./dataeUtils.js";

/**
 * Sorts an Array of objects by the "dates" property. Assumes the order should be chronological with the most recent
 * object/post being the first in the array.
 *
 * @param {Array<Object>} postData
 * @returns Array<Object> sorted version of the given array of objects using "dates" property.
 */
export function sortPostData(postData) {
    return postData.sort((a, b) => {
        let aDates = a["dates"];
        let bDates = b["dates"];
        let maxFromA = aDates.sort(compareDates)[0];
        let maxFromB = bDates.sort(compareDates)[0];
        if (maxFromA && maxFromB) return compareDates(maxFromA, maxFromB);
        if (maxFromA) return -1;
        if (maxFromB) return 1;
        return 0;
    });
}

/**
 * Given an Array of Objects (assuming postData from processTumblrPage(html)) consolidates or removes duplicates of the same object
 * based on the title property of each object. Will return a sorted version of the consolidated Array
 *
 * @param {Array<Object>} arrOfObj
 * @returns Array<Object> - each object is unique and has the combined data of any post with the same title.
 */
export function consolidateOrRemove(arrOfObj) {
    let resArr = [];
    for (const obj of arrOfObj) {
        let notInArr = true;
        // Check Array
        for (const resObj of resArr) {
            if (resObj["title"] === obj["title"]) {
                // Check if a duplicate of this is not already in the loop add
                // postInfo would be if post is reblogged or posted by someone
                if (!resObj["postInfo"].includes(obj["postInfo"][1]) && obj["postInfo"]?.length > 0) {
                    resObj["links"] = [...resObj["links"], ...obj["links"].slice(1)];
                    resObj["dates"] = [...resObj["dates"], ...obj["dates"].slice(1)];
                    resObj["postInfo"] = [...resObj["postInfo"], ...obj["postInfo"].slice(1)];
                    resObj["bodys"] = [...resObj["bodys"], ...obj["bodys"]];
                    resObj["users"] = [...resObj["users"], ...obj["users"]];
                }
                notInArr = false;
            }
        }
        if (notInArr) {
            resArr.push(obj);
        }
    }
    return sortPostData(resArr);
}
/**
 * Removes the property "wordcount" from an array of objects
 *
 * @param {Array<Object>} postData
 * @returns Array<Object> postData without the property "wordcount"
 */
export function removeWordCount(postData) {
    if (postData) {
        postData = postData.map((post, _i) => {
            const wc = post["wordcount"];
            for (let keys of Object.keys(wc)) {
                wc[keys] = 0;
            }
            return post;
        });
    }
    return postData;
}

/**
 * Adding this so backend show the wordcount but only if ran not in prod.
 * So the free tier render does not use more ram than it needs to.
 *
 * @param {Array<Object>} postData - array of objects that includes all the post data from a tumblr post (from processTumlbrPage)
 * @returns Array<Object> postData with word count added as an property postData["wordcount"]
 */
export function addWordCount(postData) {
    postData = postData.map((post, _i) => {
        const postBody = post["bodys"];
        const users = post["users"];
        const newUsers = post["wordcount"];
        if (postBody.length != users.length) return post;
        users.map((u, __i) => {
            let bodyCount = postBody[__i].match(/\w+(?:'\w+)*/g).filter((w) => {
                return users.reduce((acc, user) => acc && !w.includes(user), true);
            });
            newUsers[u] = newUsers[u] ? newUsers[u] + bodyCount.length : bodyCount.length;
        });
        return post;
    });
    return postData;
}
/**
 * Processes a tumblr page based on The Officer Academy FE rp group. Takes in a string of html to process
 *
 * @param {String} html - html from a tumblr page i.e. https://www.tumblr.com/<username here>
 * @returns Array<Object> - an Array of posts with each entry being an object with properties include
 *  id, title, wordcount, subtitle, author, postInfo, dates, links, users, body (as of 2/9/2026)
 */
export function processTumblrPage(html) {
    const $ = cheerio.load(html);
    let allPosts = [];
    const allPostsOnPage = $('article.FtjPK'); // article.FtjPK r0etU

    // Check p.F2bKK to check if a post is pinned. If it is ignore it.
    const pinned = allPostsOnPage.find(".F2bKK").length;
    allPostsOnPage.each((_i, articleEl) => {
        if (_i >= pinned) {
            const post = $(articleEl).find(".Qb2zX"); // all users + posts

            // const tags = $(el).find("div.mwjNz") // tags
            post.each((__i, el) => {
                let author = "";
                let id;
                let users = [];
                const postBody = [];
                const postDates = [];
                const jsDates = [];
                const postLinks = [];
                // LINKS CAN ALSO BE FOUND VIA find('[aria-label]') and find the elements with rel = "bookmark"
                // DATES CAN ALSO BE FOUND VIA find('[aria-label]') with label starting with posted or reblogged
                let dates = $(el).find('.f1x2m');
                const usersInPost = $(el).find(".BSUG4");
                const posts = $(el).find(".GzjsW");
                let links = $(el).find(".gg65T");
                const titleInfo = []; // [title, subtitle]

                // IMPORTANT THIS WILL MESS WITH WORDCOUNT IF YOU INCREASE OR DECREASE USERS
                usersInPost.each((___i, userEl) => {
                    const userString = $(userEl).text();
                    if (___i === 0) {
                        author = userString;
                    } else if (userString !== "" && !userString.includes('@')) {
                        users.push(userString);
                    }
                });
                if (author === "" && users.length > 0) author = users.shift();
                // use .IxFyd for asked: <text> or answered: <text>
                posts.each((___i, postEl) => {
                    if (___i === 0) { // includes title and subtitles 
                        $(postEl).find(".k31gt").each((___i, titleEl) => {
                            titleInfo.push($(titleEl).text()); // Gets title then sub-title
                        });
                    } else {
                        postBody.push($(postEl).text());
                    }
                });
                if (author.includes("asked:")) {
                    dates = $(articleEl).find('.f1x2m');
                    links = $(articleEl).find('.mYcfU .YgsXo');
                }
                dates.each((___i, datesEl) => {
                    let dateElement = $(datesEl);

                    // Tumblr may put the date in different attributes depending on
                    // the post layout or type.
                    let dateInfo = dateElement.attr("datetime") ||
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
                links.each((___i, linksEl) => {
                    postLinks.push(BASE_URL_TUMBLR + $(linksEl).attr('href'));
                });
                if (postLinks && postLinks.length > 0) id = postLinks[0].replace(/\D/g, "");
                allPosts.push({
                    id: id, title: titleInfo[0], wordcount: {}, subtitle: titleInfo[1], author: author,
                    postInfo: postDates, dates: jsDates, links: postLinks, users: users, bodys: postBody
                });
            });
        }
    });
    return allPosts;
}