import fs from 'fs';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import pinoHttp from 'pino-http';
import { AppConfig } from './config';
import { logger, logLevelController } from './logger';
import { createMetaRouter } from './routes/meta';
import { createDebugRouter } from './routes/debug';
import { debugSession } from './debug/debugSession';
import { createDevicesRouter, DevicesRouterDependencies } from './routes/devices';
import { createEntityDiscoveryRouter } from './routes/entityDiscovery';
import { createRoomsRouter } from './routes/rooms';
import { createZonesRouter } from './routes/zones';
import { createSettingsRouter } from './routes/settings';
import { createLiveRouter } from './routes/live';
import { createCustomAssetsRouter } from './routes/customAssets';
import { createHeatmapRouter } from './routes/heatmap';
import { createDeviceMappingsRouter } from './routes/deviceMappings';
import { createFirmwareRouter } from './routes/firmware';
import { createZoneBackupsRouter } from './routes/zoneBackups';
import { createDeviceApiConnectionRouter } from './routes/deviceApiConnection';
import { deviceApiStorage } from './config/deviceApiStorage';
import type { IHaReadTransport } from './ha/readTransport';
import { HA_PROBE_TIMEOUT_MS, ReadTransportHealthChecker } from './ha/transportHealth';
import { testRestConnection } from './ha/transportFactory';
import type { IHaWriteClient } from './ha/writeClient';
import type { DeviceProfileLoader } from './domain/deviceProfiles';
import { deviceEntityService } from './domain/deviceEntityService';
import { migrationService } from './domain/migrationService';
import { EsphomeConfigEntryLookup, type EsphomeEntryLookup } from './domain/esphomeOwnership';
import { DeviceReassignmentService } from './domain/deviceReassignment';

export interface TransportStatus {
  readTransport: 'websocket' | 'rest';
  writeTransport: 'rest';
  wsAvailable: boolean;
  restAvailable: boolean;
}

export interface ServerDependencies {
  readTransport: IHaReadTransport;
  writeClient: IHaWriteClient;
  profileLoader: DeviceProfileLoader;
  transportStatus: TransportStatus;
  /** Shared ESPHome config entry lookup; created from the HA config when absent. */
  esphomeEntries?: EsphomeEntryLookup;
}

const DEBUG_STATUS_PATH = '/api/debug/status';
const DEBUG_CLIENT_LOGS_PATH = '/api/debug/client-logs';

export const createServer = (config: AppConfig, deps?: ServerDependencies): express.Express => {
  const app = express();

  const httpLogger = pinoHttp({
    logger,
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    autoLogging: {
      // Debug polling and client log uploads would otherwise flood the captured logs.
      ignore: (req) => {
        const url = req.url ?? '';
        return url.startsWith(DEBUG_STATUS_PATH) || url.startsWith(DEBUG_CLIENT_LOGS_PATH);
      },
    },
  });
  // pino-http logs through a child logger; keep it at the debug session level.
  logLevelController.register(httpLogger.logger);
  app.use(httpLogger);

  // Client log batches may exceed the global 100 KB body limit. Registered first,
  // so the global parser below skips bodies that are already parsed.
  app.use(DEBUG_CLIENT_LOGS_PATH, express.json({ limit: '1mb' }));
  app.use(express.json());

  const esphomeEntries: EsphomeEntryLookup | undefined = deps
    ? deps.esphomeEntries ?? new EsphomeConfigEntryLookup({ baseUrl: config.ha.baseUrl, token: config.ha.token })
    : undefined;
  const reassignment = deps
    ? new DeviceReassignmentService({
        readTransport: deps.readTransport,
        esphomeEntries,
        profileModels: (profileId) => {
          const profile = deps.profileLoader.getProfileById(profileId) as
            | { model?: string; label?: string }
            | undefined;
          return [profile?.model, profile?.label].filter((value): value is string => typeof value === 'string');
        },
      })
    : undefined;

  app.use('/api/meta', createMetaRouter(config, deps?.transportStatus));
  app.use('/api/debug', createDebugRouter({
    config,
    session: debugSession,
    transportStatus: deps?.transportStatus,
    readTransport: deps?.readTransport,
    profileLoader: deps?.profileLoader,
    reassignment,
  }));
  app.use('/api/rooms', createRoomsRouter());
  app.use('/api/zones', createZonesRouter());
  app.use('/api/settings', createSettingsRouter());
  app.use('/api/custom-assets', createCustomAssetsRouter());
  app.use('/api/device-mappings', createDeviceMappingsRouter({
    readTransport: deps?.readTransport,
    profileLoader: deps?.profileLoader,
    esphomeEntries,
  }));

  // Routes that require HA dependencies
  if (deps) {
    // Initialize deviceEntityService with profileLoader
    deviceEntityService.setProfileLoader(deps.profileLoader);

    // Run migration on startup (async, non-blocking)
    migrationService
      .migrateAllOnStartup()
      .catch((error) => {
        logger.error({ error }, 'Entity mapping migration failed on startup');
      })
      // Then re-attach mappings left on vanished device records (never throws).
      .then(() => reassignment?.reconcile());
    const devicesDeps: DevicesRouterDependencies = {
      readTransport: deps.readTransport,
      writeClient: deps.writeClient,
      profileLoader: deps.profileLoader,
      esphomeEntries,
      reassignment,
    };
    app.use('/api/devices', createDevicesRouter(devicesDeps));
    app.use('/api/devices', createEntityDiscoveryRouter({
      readTransport: deps.readTransport,
      profileLoader: deps.profileLoader,
      esphomeEntries,
    }));
    app.use('/api/devices', createHeatmapRouter({
      haConfig: config.ha,
      readTransport: deps.readTransport,
      profileLoader: deps.profileLoader,
    }));
    app.use('/api/devices', createDeviceApiConnectionRouter(deviceApiStorage));
    app.use('/api/live', createLiveRouter(deps.readTransport, deps.writeClient, deps.profileLoader));

    // Firmware update routes
    app.use('/api/firmware', createFirmwareRouter({
      config: config.firmware,
      writeClient: deps.writeClient,
      readTransport: deps.readTransport,
      esphomeEntries,
    }));

    // Zone backup and restore routes
    app.use('/api/zone-backups', createZoneBackupsRouter({
      readTransport: deps.readTransport,
      writeClient: deps.writeClient,
      profileLoader: deps.profileLoader,
    }));
  }

  // The Supervisor watchdog (config.yaml) polls this; a 503 makes it restart the add-on.
  // Unhealthy only when HA answers over REST but the WebSocket has been down for too long;
  // during an HA outage the transport reconnects by itself and must not be restarted.
  const healthChecker = new ReadTransportHealthChecker(deps?.readTransport, () =>
    testRestConnection({ baseUrl: config.ha.baseUrl, token: config.ha.token, mode: config.ha.mode }, HA_PROBE_TIMEOUT_MS)
  );
  app.use('/api/health', async (_req, res) => {
    const health = await healthChecker.check();
    if (!health.healthy) {
      logger.warn(
        { disconnectedForMs: health.disconnectedForMs },
        'Health check: Home Assistant is reachable but the WebSocket has been disconnected too long; reporting unhealthy'
      );
      res.status(503).json({
        status: 'unhealthy',
        reason: 'Home Assistant WebSocket disconnected',
        disconnectedForMs: health.disconnectedForMs,
      });
      return;
    }
    res.json({ status: 'ok' });
  });

  if (config.frontendDist && fs.existsSync(config.frontendDist)) {
    const indexHtml = path.join(config.frontendDist, 'index.html');

    app.use(express.static(config.frontendDist));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtml);
    });
    logger.info({ frontendDist: config.frontendDist }, 'Serving frontend assets');
  } else {
    logger.warn(
      { frontendDist: config.frontendDist },
      'Frontend assets not found; UI will not be served by backend',
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error({ err }, 'Unhandled error');
    res.status(500).json({ message: 'Internal server error' });
  });

  return app;
};
