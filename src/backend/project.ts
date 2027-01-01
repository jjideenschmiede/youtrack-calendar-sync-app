import * as common from './common';
import type {Handler, ProjectContext} from './common';
import type {ProjectConfig, ProjectPlan} from './model';
import * as planning from './planning';

function config(ctx: ProjectContext): ProjectConfig {
  const project = common.readMapping(ctx.project);
  return {
    fields: project.fields,
    mapping: project.mapping,
    detected: project.detected,
    saved: project.saved,
    confidential: project.confidential
  };
}

function plan(ctx: ProjectContext): ProjectPlan {
  const user = common.requireUser(ctx.currentUser);
  return planning.projectIssues(ctx.settings, ctx.project, user, planning.MAX_PLANNED_ISSUES, planning.checkDeadline());
}

export const httpHandler: Handler<ProjectContext> = {
  endpoints: [
    {
      scope: 'project',
      method: 'GET',
      path: 'plan',
      handle: (ctx) => {
        common.respond(ctx, () => plan(ctx));
      }
    },
    {
      scope: 'project',
      method: 'GET',
      path: 'config',
      permissions: ['UPDATE_PROJECT'],
      handle: (ctx) => {
        common.respond(ctx, () => config(ctx));
      }
    },
    {
      scope: 'project',
      method: 'POST',
      path: 'config',
      permissions: ['UPDATE_PROJECT'],
      handle: (ctx) => {
        common.respond(ctx, () => {
          common.saveMapping(ctx.project, common.requestBody(ctx));
          return config(ctx);
        });
      }
    }
  ]
};
