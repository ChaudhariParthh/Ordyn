import {dispatchLocalJobs} from "../src/server/jobs/local-dispatch.ts";
const watch=process.argv.includes("--watch");
let stopping=false;
process.on("SIGINT",()=>{stopping=true;});
process.on("SIGTERM",()=>{stopping=true;});
do {
  try { console.log(JSON.stringify(await dispatchLocalJobs())); }
  catch { console.error("Local job dispatch unavailable."); if(!watch)process.exitCode=1; }
  if(watch&&!stopping)await new Promise(resolve=>setTimeout(resolve,60000));
} while(watch&&!stopping);
