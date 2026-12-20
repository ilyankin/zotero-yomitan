module.exports = {
  forbidden: [
    {name: "no-cycles", severity: "error", from: {}, to: {circular: true}},
    {name: "pure-core", severity: "error", from: {path: "^src/core/"}, to: {pathNot: "^src/core/"}},
    {name: "runtime-only", severity: "error", from: {path: "^src/"}, to: {path: "^(tests|scripts|node_modules)/"}},
    {name: "local-imports", severity: "error", from: {}, to: {couldNotResolve: true, pathNot: "^yomitan/"}},
  ],
  options: {doNotFollow: {path: "node_modules"}},
};
