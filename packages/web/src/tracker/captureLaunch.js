// Side-effect import for main.js, placed before the router: the router reads
// the address bar when its module loads, so "?track" must be stripped first.
import { captureTrackerLaunch } from './launchParam'

captureTrackerLaunch()
