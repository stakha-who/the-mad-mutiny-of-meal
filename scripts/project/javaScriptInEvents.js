

const scriptsInEvents = {

	async EventSheet1_Event1_Act9(runtime, localVars)
	{
		globalThis.MealMaze.start(runtime);
	},

	async EventSheet1_Event6_Act1(runtime, localVars)
	{
		globalThis.MealMaze.tick();
	},

	async EventSheet1_Event8_Act1(runtime, localVars)
	{
		globalThis.MealMaze.left();
	},

	async EventSheet1_Event10_Act2(runtime, localVars)
	{
		globalThis.MealMaze.swing();
	},

	async EventSheet1_Event12_Act1(runtime, localVars)
	{
		globalThis.MealMaze.spawn();
	},

	async EventSheet1_Event13_Act1(runtime, localVars)
	{
		globalThis.MealMaze.see(runtime.objects.enemy.getPickedInstances());
	},

	async EventSheet1_Event16_Act3(runtime, localVars)
	{
		globalThis.MealMaze.showBars(runtime.objects.enemy.getPickedInstances());
	},

	async EventSheet1_Event17_Act1(runtime, localVars)
	{
		globalThis.MealMaze.dropKetchup(runtime.objects.enemy.getPickedInstances());
	},

	async EventSheet1_Event17_Act3(runtime, localVars)
	{
		for (const e of runtime.objects.enemy.getPickedInstances()) if (e.instVars.HealthbarUID > 0) runtime.getInstanceByUid(e.instVars.HealthbarUID)?.destroy();
	},

	async EventSheet1_Event19_Act1(runtime, localVars)
	{
		globalThis.MealMaze.finish();
	},

	async EventSheet1_Event23_Act1(runtime, localVars)
	{
		globalThis.MealMaze.finish();
	},

	async EventSheet1_Event24_Act1(runtime, localVars)
	{
		globalThis.MealMaze.escape();
	},

	async EventSheet2_Event1_Act2(runtime, localVars)
	{
		globalThis.MealMaze.menu(runtime);
	},

	async EventSheet2_Event2_Act2(runtime, localVars)
	{
		globalThis.MealMaze.newGame();
	},

	async EventSheet2_Event3_Act1(runtime, localVars)
	{
		globalThis.MealMaze.load();
	},

	async EventSheet2_Event4_Act1(runtime, localVars)
	{
		globalThis.MealMaze.menuTick();
	},

	async EventSheet3_Event4_Act1(runtime, localVars)
	{
		globalThis.MealMaze.defeat(runtime);
	}
};

globalThis.C3.JavaScriptInEvents = scriptsInEvents;
