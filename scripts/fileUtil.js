import { METRICS_PATH, RES_PATH } from '../constants.js';
import * as fs from 'node:fs';
import path from 'node:path';

/**
 * Wrties the JSON string of content to the RES_PATH/<pathAndFileName>.json in synchronous (pauses thread to write).
 * Will pad/tab the JSON content in the file for easier reading
 * Creates directories along the way if they do not exist.
 * 
 * @param {*} pathAndfileName - path and filename we want to give the file
 * @param {*} content - javascript data that we want to put in the file as json
 */
function writeJson(pathAndfileName, content) {
    let fullPath = RES_PATH + pathAndfileName + '.json';

    try {
        // Create all directories in the path if they don't exist
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });

        fs.writeFileSync(fullPath, JSON.stringify(content, null, '\t'), 'utf8');

        console.log(`Wrote to ${fullPath}`);
    } catch (error) {
        console.log(`Error writing to ${fullPath}`, error);
    }
}

/**
 * Given a pathAndFileName adds the RES_PATH and .json attribute and tries to read a file in synchronous (pauses thread to read).
 * If the file exists returns and parses the JSON in the file otherwise returns undefined.
 * 
 * @param {String} pathAndfileName 
 * @returns Object - returns the JSON or undefined.
 */
function readJson(pathAndfileName) {
    let fullPath = RES_PATH + pathAndfileName + '.json'
    try {
        if (fs.existsSync(fullPath)) {
            let data = fs.readFileSync(fullPath); 
            console.log(`Read file ${fullPath}`)
            return JSON.parse(data)
        }
    } catch (error) {
        console.log(`An error in reading ${fullPath}`, error)
    }
    return undefined
}

/**
 * Wrties the JSON string of content to the RES_PATH/METRICS_PATH/<pathAndFileName>.json in synchronous.
 * Will pad/tab the JSON content in the file for easier reading (pauses thread to write)
 * Creates directories along the way if they do not exist.
 * 
 * @param {String} pathAndfileName
 * @param {*} content - javascript data that we want to put in the file as json
 */
function writeMetricJson(pathAndfileName, content) {
    return writeJson(METRICS_PATH + pathAndfileName, content);
}

/**
 * Given a pathAndFileName adds the RES_PATH/METRICS_PATH and .json attribute and tries to read a file in synchronous.
 * If the file exists returns and parses the JSON in the file otherwise returns undefined.
 * 
 * @param {String} pathAndfileName 
 * @returns Object - returns the JSON or undefined.
 */
function readMetricsJson(pathAndfileName) {
    return readJson(METRICS_PATH + pathAndfileName)
}

export { readJson, readMetricsJson, writeJson, writeMetricJson }
