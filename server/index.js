import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import User from './models/User.js';
import { corsOptions, requireAdmin, textFieldsOnly, escapeHtml } from './security.js';
import Config from './models/Config.js';
import ContactMessage from './models/ContactMessage.js';
import { registerUser, checkStudentExists } from './controllers/UserController.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/celestius';

// Middlewares
app.disable('x-powered-by');
app.use(cors(corsOptions));
app.use(express.json({ limit: '20kb' }));

// Stops query operators in user input from being run by MongoDB
mongoose.set('sanitizeFilter', true);

// Serverless MongoDB Connection Pooling / Caching
let cachedConnection = null;

const connectDB = async () => {
  if (cachedConnection && mongoose.connection.readyState === 1) {
    return cachedConnection;
  }

  try {
    const conn = await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      bufferCommands: false,
    });
    cachedConnection = conn;
    console.log('✓ [DATABASE] MongoDB connected successfully');

    // Ensure recruitment config document exists and has registrationCloseDate & closedRoles physically written to MongoDB
    try {
      const defaultCloseDate = new Date("2026-10-15T23:59:59+05:30");
      const defaultClosedRoles = ["Backend Developer"];
      const existingConfig = await Config.findOne({ key: 'recruitment_config' }).lean();
      if (!existingConfig) {
        await Config.create({
          key: 'recruitment_config',
          recruitmentOpenStatus: true,
          registrationCloseDate: defaultCloseDate,
          closedRoles: defaultClosedRoles,
        });
        console.log('✓ [DATABASE] Initialized recruitment_config document with recruitmentOpenStatus: true, registrationCloseDate, and closedRoles: [Backend Developer]');
      } else {
        const updateFields = {};
        if (!existingConfig.registrationCloseDate) {
          updateFields.registrationCloseDate = defaultCloseDate;
        }
        if (!existingConfig.closedRoles || !Array.isArray(existingConfig.closedRoles)) {
          updateFields.closedRoles = defaultClosedRoles;
        }
        if (Object.keys(updateFields).length > 0) {
          await Config.updateOne(
            { key: 'recruitment_config' },
            { $set: updateFields }
          );
          console.log('✓ [DATABASE] Updated existing recruitment_config document with fields:', Object.keys(updateFields).join(', '));
        }
      }
    } catch (cfgErr) {
      console.warn('! [DATABASE] Could not verify recruitment_config initialization:', cfgErr.message);
    }

    return conn;
  } catch (err) {
    console.warn('! [DATABASE] MongoDB connection error:', err.message);
    return null;
  }
};

// Middleware to ensure DB connection is established on serverless function invocations
app.use(async (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    await connectDB();
  }
  next();
});

// Immediate initial attempt for local or pre-warmed instances
connectDB();

// Root & API welcome endpoints for browser checks
app.get(['/', '/api'], (req, res) => {
  res.status(200).json({
    success: true,
    service: 'Celestius Backend API',
    status: 'online',
    timestamp: new Date().toISOString(),
    endpoints: {
      health: '/api/health',
      stats: '/api/stats',
      recruitmentStatus: '/api/recruitment/status',
      studentCheck: 'POST /api/students/check',
      studentRegister: 'POST /api/students/register',
      contact: 'POST /api/contact'
    }
  });
});

// Register a new student application
app.post('/register', textFieldsOnly, registerUser);
app.post('/api/students/register', textFieldsOnly, registerUser);

// Check if student already registered (email, regNumber, mobile)
app.post('/api/students/check', textFieldsOnly, checkStudentExists);
app.post('/check-student', textFieldsOnly, checkStudentExists);

// Recruitment Open Status Check API
app.get('/api/recruitment/status', async (req, res) => {
  try {
    const config = await Config.findOne({ key: 'recruitment_config' });
    if (!config) {
      return res.status(200).json({
        success: false,
        recruitmentOpenStatus: false,
        message: "Recruitment config document not initialized.",
      });
    }

    const manualStatus = config.recruitmentOpenStatus === true;
    const registrationCloseDate = config.registrationCloseDate || null;
    
    // Auto-calculate if registration deadline has passed
    const isPastDeadline = registrationCloseDate ? (Date.now() > new Date(registrationCloseDate).getTime()) : false;
    const recruitmentOpenStatus = manualStatus && !isPastDeadline;

    return res.status(200).json({
      success: true,
      recruitmentOpenStatus,
      closedRoles: Array.isArray(config.closedRoles) ? config.closedRoles : ['Backend Developer'],
    });
  } catch (error) {
    console.error("Error fetching recruitment status:", error);
    // When backend database is disconnected, default strictly to closed state
    return res.status(503).json({
      success: false,
      recruitmentOpenStatus: false,
      closedRoles: ['Backend Developer'],
      error: "Backend database disconnected",
      message: "Recruitment status currently unavailable. Defaulting to closed.",
    });
  }
});

// Update Recruitment Open Status, Deadline & Closed Roles API
app.post('/api/recruitment/status', requireAdmin, async (req, res) => {
  try {
    const { recruitmentOpenStatus, registrationCloseDate, closedRoles } = req.body;
    const update = {};

    if (typeof recruitmentOpenStatus === 'boolean') {
      update.recruitmentOpenStatus = recruitmentOpenStatus;
    }

    if (Array.isArray(closedRoles)) {
      update.closedRoles = closedRoles;
    }

    if (registrationCloseDate) {
      const parsedDate = new Date(registrationCloseDate);
      if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid registrationCloseDate format. Please provide a valid ISO date string.",
        });
      }
      update.registrationCloseDate = parsedDate;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide recruitmentOpenStatus (boolean), registrationCloseDate (ISO date string), and/or closedRoles (array of strings).",
      });
    }

    const config = await Config.findOneAndUpdate(
      { key: 'recruitment_config' },
      update,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    const isPastDeadline = config.registrationCloseDate ? (Date.now() > new Date(config.registrationCloseDate).getTime()) : false;
    const effectiveOpenStatus = config.recruitmentOpenStatus && !isPastDeadline;

    return res.status(200).json({
      success: true,
      recruitmentOpenStatus: effectiveOpenStatus,
      manualStatus: config.recruitmentOpenStatus,
      isPastDeadline,
      registrationCloseDate: config.registrationCloseDate,
      message: `Recruitment configuration updated successfully.`,
    });
  } catch (error) {
    console.error("Error updating recruitment status:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update recruitment status."
    });
  }
});

// Health Check API
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'online',
    service: 'celestius-backend',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    database: {
      connected: mongoose.connection.readyState === 1,
      state: ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] || 'unknown',
    },
  });
});

// Contact Us API (Saves inquiry to MongoDB and sends Brevo email notification)
app.post('/api/contact', textFieldsOnly, async (req, res) => {
  try {
    const { name, email, category, subject, message } = req.body;

    if (!name?.trim() || !email?.trim() || !message?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and message are required fields.',
      });
    }

    // Generate unique reference ID (e.g. CLS-TX-8492)
    const randomCode = Math.floor(1000 + Math.random() * 9000);
    const referenceId = `CLS-TX-${randomCode}`;

    let savedMessage = null;
    try {
      savedMessage = await ContactMessage.create({
        referenceId,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        category: category?.trim() || 'General Inquiry',
        subject: subject?.trim() || 'No Subject Provided',
        message: message.trim(),
      });
      console.log(`✓ [CONTACT] Stored new inquiry ${referenceId} from ${name.trim()} (${email.trim()})`);
    } catch (dbErr) {
      console.warn('! [CONTACT] Database save failed (running in offline/fallback mode):', dbErr.message);
    }

    // Dispatch notification email using Brevo (Sendinblue) Transactional API
    let emailDispatched = false;
    let emailError = null;

    const brevoApiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL || 'celestius.club@gmail.com';
    const senderName = process.env.BREVO_SENDER_NAME || 'Club Celestius';
    const notificationRecipient = process.env.BREVO_NOTIFICATION_EMAIL || 'celestius.club@gmail.com';

    if (brevoApiKey && brevoApiKey.trim() !== '') {
      try {
        const emailPayload = {
          sender: {
            name: senderName,
            email: senderEmail,
          },
          to: [
            {
              email: notificationRecipient,
              name: 'Celestius Executive Desk',
            },
          ],
          replyTo: {
            email: email.trim().toLowerCase(),
            name: name.trim(),
          },
          subject: `[Celestius Dispatch] ${category || 'General'}: ${subject || 'New Inquiry'} (${referenceId})`,
          htmlContent: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #0c0c10; color: #f4f4f5; border: 1px solid #27272a; border-radius: 12px; overflow: hidden;">
              <div style="background: linear-gradient(135deg, #18181b 0%, #27272a 100%); padding: 24px; border-bottom: 2px solid #FFCC00;">
                <h2 style="color: #FFCC00; margin: 0 0 4px 0; font-size: 22px; text-transform: uppercase; letter-spacing: 1px;">Celestius Dispatch System</h2>
                <p style="color: #a1a1aa; margin: 0; font-size: 12px;">New Contact Inquiry Received &bull; Ref: <strong style="color: #ffffff;">${referenceId}</strong></p>
              </div>
              <div style="padding: 24px; font-size: 14px; line-height: 1.6;">
                <div style="margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #27272a;">
                  <p style="margin: 4px 0;"><strong style="color: #FFCC00;">Sender Name:</strong> ${escapeHtml(name.trim())}</p>
                  <p style="margin: 4px 0;"><strong style="color: #FFCC00;">Sender Email:</strong> <a href="mailto:${escapeHtml(email.trim())}" style="color: #38bdf8;">${escapeHtml(email.trim())}</a></p>
                  <p style="margin: 4px 0;"><strong style="color: #FFCC00;">Channel / Category:</strong> ${escapeHtml(category || 'General Inquiry')}</p>
                  <p style="margin: 4px 0;"><strong style="color: #FFCC00;">Subject:</strong> ${escapeHtml(subject || 'No Subject')}</p>
                </div>
                <div style="margin-top: 16px;">
                  <strong style="color: #FFCC00; display: block; margin-bottom: 8px;">Message Content:</strong>
                  <div style="background-color: #18181b; padding: 16px; border-radius: 8px; border-left: 3px solid #FFCC00; white-space: pre-wrap; color: #e4e4e7;">${escapeHtml(message.trim())}</div>
                </div>
              </div>
              <div style="background-color: #121216; padding: 14px 24px; text-align: center; font-size: 11px; color: #71717a; border-top: 1px solid #27272a;">
                This dispatch was logged from the Celestius website contact portal. Simply reply to this email to respond directly to the sender.
              </div>
            </div>
          `,
        };

        const brevoResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': brevoApiKey.trim(),
            'Accept': 'application/json',
          },
          body: JSON.stringify(emailPayload),
        });

        if (brevoResponse.ok) {
          emailDispatched = true;
          console.log(`✓ [BREVO] Email dispatch sent successfully for inquiry ${referenceId}`);
        } else {
          const errData = await brevoResponse.json().catch(() => ({}));
          emailError = errData.message || `Brevo returned HTTP ${brevoResponse.status}`;
          console.warn(`! [BREVO] Email dispatch failed:`, emailError);
        }
      } catch (mailErr) {
        emailError = mailErr.message;
        console.warn(`! [BREVO] Network error dispatching email:`, mailErr.message);
      }

      // Update email dispatch status in database if available
      if (savedMessage) {
        try {
          savedMessage.emailDispatched = emailDispatched;
          savedMessage.emailError = emailError;
          await savedMessage.save();
        } catch (updateErr) {
          console.warn('! [CONTACT] Could not update email status in DB:', updateErr.message);
        }
      }
    } else {
      console.log('ℹ [BREVO] BREVO_API_KEY not configured in server/.env — saved to MongoDB only.');
    }

    return res.status(200).json({
      success: true,
      referenceId,
      message: 'Transmission received successfully.',
      emailDispatched,
    });
  } catch (error) {
    console.error('Error handling contact submission:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to process transmission.'
    });
  }
});


// Overall Club Statistics (Public or Authenticated)
app.get('/api/stats', async (req, res) => {
  try {
    let totalUsers = 0;
    if (mongoose.connection.readyState === 1) {
      totalUsers = await User.countDocuments();
    }
    res.status(200).json({
      success: true,
      stats: {
        totalMembers: totalUsers + 128, // base active club members
        eventsOrganized: 14,
        projectsShipped: 22,
        activeTeams: 7,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

// Bad JSON, oversized bodies and unexpected errors get a plain reply, never a stack trace
app.use((err, req, res, next) => {
  console.error('Request error:', err.message);
  res.status(err.status || 500).json({ success: false, message: 'Request could not be processed.' });
});

// Export default for Vercel serverless functions
export default app;

// Only bind to local port when not running inside Vercel serverless environment
if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`=========================================`);
    console.log(`  CELESTIUS BACKEND SERVER RUNNING       `);
    console.log(`  PORT: ${PORT}                          `);
    console.log(`  URL: http://localhost:${PORT}          `);
    console.log(`=========================================`);
  });
}
