
import 'dotenv/config';
import express from 'express';

import fotmobMatchPageRoute from './routes/fotmob-match-page.js';
import fotmobTeamRoute from './routes/fotmob-team.js';
import fotmobMatchesRoute from './routes/fotmob-matches.js';

const app = express();

app.use(express.json());

app.use((req, res, next) => {
    console.log('📌', req.method, req.originalUrl);
    next();
});

app.get('/', (_, res) => {
    res.send('✅ Server alive');
});

app.use('/test-fotmob-page', fotmobMatchPageRoute);
app.use('/team', fotmobTeamRoute);
app.use('/matches', fotmobMatchesRoute);

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
    console.log(`🚀 Running on port ${PORT}`);
});
