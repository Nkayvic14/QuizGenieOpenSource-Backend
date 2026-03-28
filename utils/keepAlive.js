import cron from 'node-cron';
import axios from 'axios';

class KeepAliveScheduler {
  constructor(appUrl, options = {}) {
    this.appUrl = appUrl;
    this.interval = options.interval || '*/14 * * * *'; // Every 14 minutes
    this.endpoints = options.endpoints || ['/api/health', '/api/quizzes'];
    this.isActive = false;
    this.failedPings = 0;
  }

  async pingEndpoint(endpoint) {
    try {
      const start = Date.now();
      const response = await axios.get(`${this.appUrl}${endpoint}`, {
        timeout: 10000 // 10 second timeout
      });
      const duration = Date.now() - start;
      
      console.log(`✅ ${endpoint} - Status: ${response.status} - ${duration}ms`);
      this.failedPings = 0; // Reset failed counter on success
      return true;
    } catch (error) {
      this.failedPings++;
      console.error(`❌ ${endpoint} - Failed (${this.failedPings}/3):`, error.message);
      return false;
    }
  }

  async performPing() {
    if (!this.isActive) return;
    
    console.log('🔄 Running keep-alive check at:', new Date().toISOString());
    
    // Try endpoints in order until one succeeds
    for (const endpoint of this.endpoints) {
      const success = await this.pingEndpoint(endpoint);
      if (success) break;
    }

    // If failed 3 times in a row, log warning
    if (this.failedPings >= 3) {
      console.warn('⚠️ Multiple keep-alive failures - server might be down');
    }
  }

  start() {
    if (this.isActive) return;
    
    this.isActive = true;
    console.log('🚀 Keep-alive scheduler started - Interval:', this.interval);
    
    // Run immediately on start
    this.performPing();
    
    // Schedule regular pings
    cron.schedule(this.interval, () => {
      this.performPing();
    });
  }

  stop() {
    this.isActive = false;
    console.log('🛑 Keep-alive scheduler stopped');
  }
}

export default KeepAliveScheduler;