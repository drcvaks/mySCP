const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname);
const previous = config.resolver.blockList;
const escape = value => Array.from(value).map(char => "\\^$.*+?()[]{}|".includes(char) ? "\\" + char : char).join("");
// Local source documents and test exports are not application modules.
config.resolver.blockList = [
  ...(Array.isArray(previous) ? previous : previous ? [previous] : []),
  ...["tmp", "Content"].map(folder => new RegExp("^" + path.resolve(__dirname, folder).split(path.sep).map(escape).join("[\\\\/]") + "[\\\\/]"))
];
module.exports = config;
