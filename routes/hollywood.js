import express from 'express';

const router = express.Router();

const HOLLYWOOD_API_URL =
    'https://betapi.hollywoodbets.net/api/sports/1/todayscoupon?betTypeId=15&lang=en';

router.get('/', async (req, res) => {
    try {
        console.log('🎰 Fetching Hollywoodbets coupon...');

        const response = await fetch(HOLLYWOOD_API_URL, {
            headers: {
                Accept: 'application/json',
                'User-Agent': 'Mozilla/5.0'
            },
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
            return res.status(response.status).json({
                success: false,
                error: 'Hollywoodbets API request failed',
                status: response.status
            });
        }

        const data = await response.json();

        console.log('✅ Hollywoodbets coupon fetched successfully');

        return res.json(data);
    } catch (error) {
        console.error('❌ Hollywoodbets fetch failed:', error);

        return res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

export default router;