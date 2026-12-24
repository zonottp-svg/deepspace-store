const path=require('path');
module.exports=require('../lib/store').createHandler(path.join(__dirname,'..'));
