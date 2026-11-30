// ==UserScript==
// @name         ConnectWise - Dispatch Portal Tweaks
// @version      1.2.0
// @description  TODO
// @author       Tim Pilius
// @match        https://na.myconnectwise.net/*
// @icon         https://www.connectwise.com/globalassets/media/logos/company-logos/connectwise-logo-favicon.png
// @top-level-await
// @noframes     This prevents the script from being loaded twice due to CW's iframes
// ==/UserScript==

// TODO document what it does
// TODO this probably needs to be broken up into multiple files once this has been moved over to an extension.  There are too many things that overlap on too many of
//      CW's views.

'use strict';

// #region Functions

// Maps Name -> Index
let columnMap = new Map();

// Goes through all of the table rows and replaces the contents of each 'Ticket #' and 'Summary Description' cell with
// a link to the ticket that can be middle clicked to open in a new tab
function AddLinksToTableRows()
{
    // Needs to be done every time in case the user navigates to a different page.  Each grid can potentially have a different column layout
    columnMap = new Map();

    // Finding all rows from the bottom table
    const allRows = document.getElementsByClassName("cw-ml-row");
    if (allRows.length === 0)
    {
        return;
    }

    for (let i = 0; i < allRows.length; i++)
    {
        const row = allRows[i];

        // Finding the "Ticket #" cell
        const ticketCell = row.querySelector(`[cellindex="${FindColumnIndex("Ticket #")}"] div a`);
        if (ticketCell === null)
        {
            continue;
        }

        const ticketId = ticketCell.innerText;
        const ticketUrl = `https://na.myconnectwise.net/v2025_1/connectwise.aspx?fullscreen=false&locale=en_US#startscreen=sr150&` +
            `state=%7B%22p%22:%22sr150%22,%20%22s%22:%7B%22p%22:%7B%22pid%22:184,%20%22rd%22:${ticketId},%20%22screenid%22:%22sr100%22%7D%7D%7D`;

        // Adds link that can be clicked with middle mouse button
        ticketCell.target = "_blank";
        ticketCell.href = `${ticketUrl}`;
        // Prevents ConnectWise from changing the view from the Dispatch portal to the ticket when you left click it.  Will instead open in a new tab.
        ticketCell.className = "";

        // Adding a url to the existing description link that is unclickable
        const descriptionLink = row.querySelector(`[cellindex="${FindColumnIndex("Summary Description")}"] div a`);
        if (descriptionLink === null)
        {
            continue;
        }
        descriptionLink.target = "_blank";
        descriptionLink.href = `${ticketUrl}`;
        descriptionLink.className = "";
    }
}

// Grids in CW can have their columns in any user defined order, so they won't always be a known order.  This will find a column's index by its title/name.
function FindColumnIndex(columnName)
{
    if (columnMap.size !== 0)
    {
        return columnMap.get(columnName);
    }

    const columns = document.querySelectorAll("div.cw-ml-header tr.GMDB3DUBCFI:nth-child(1) td");
    for (let i = 0; i < columns.length; i++)
    {
        const name = columns[i].querySelector("span").innerText;
        columnMap.set(name, i);
    }
    return columnMap.get(columnName);
}

// #endregion Functions

// #region Notification logic

let previousRows = [];
let firstRun = true;
function MonitorBoardTickets()
{
    // This should only run on the dispatch schedule page, since this is where I keep track of tickets coming in.
    // TODO figure out if I need to use the captured url here.
    if (!window.location.href.includes("DispatchSchedule"))
    {
        return;
    }

    // Don't want to notify on first page load since its annoying.
    if (firstRun)
    {
        firstRun = false;
        return;
    }

    const parsedRows = [];
    // Finding all rows from the bottom table, running through them and extract what info I need
    const allRows = document.getElementsByClassName("cw-ml-row");
    for (let i = 0; i < allRows.length; i++)
    {
        const row = allRows[i];

        // Finding the cells that we're interested in
        const ticketCell = row.querySelector(`[cellindex="${FindColumnIndex("Ticket #")}"] div a`);
        const statusCell = row.querySelector(`[cellindex="${FindColumnIndex("Status")}"] div`);
        const updatedCell = row.querySelector(`[cellindex="${FindColumnIndex("Last Update")}"] div`);

        parsedRows.push(new TableRow(ticketCell.innerText, statusCell.innerText, updatedCell.innerText));
    }

    ShouldNotify(parsedRows);
    previousRows = parsedRows;
}

// TODO comment.  Crappy name and should be refactored.
// TODO this appears to be notifying if the number of tickets decrease
function ShouldNotify(parsedRows)
{
    const notificationsEnabledCheckbox = document.querySelector("#notifications-enabled-checkbox");
    if (notificationsEnabledCheckbox.checked === false)
    {
        return;
    }

    // If there are no rows then why are we notifying?
    if (parsedRows.length === 0)
    {
        return;
    }

    // Build lookup of previous tickets by ticket number
    const prevMap = new Map();
    for (const row of previousRows)
    {
        prevMap.set(row.ticketNum, row.status);
    }

    // If the row count increased then we should play a sound.
    if (parsedRows.length > previousRows.length)
    {
        //TODO give a better message
        SendNotification("There are new tickets to look at!");
        return;
    }

    // If ticket count decreased, only notify if any remaining ticket changed status
    if (parsedRows.length < previousRows.length)
    {
        for (const row of parsedRows)
        {
            const prevStatus = prevMap.get(row.ticketNum);

            // New ticket appeared unexpectedly or status changed
            if (prevStatus === undefined || prevStatus !== row.status)
            {
                SendNotification("Ticket status changed!");
                return;
            }
        }

        // Count decreased and no status changes → do not notify
        return;
    }
}

/**
 * Sends a desktop notification with the specified message.
 * @param {string} message
 */
async function SendNotification(message)
{
    if (Notification.permission === 'default')
    {
        await Notification.requestPermission();
    }
    if (Notification.permission === 'granted')
    {
        new Notification('ConnectWise', { body: message });
    }
}

// TODO consider persisting this setting between page refreshes
let notificationsCheckboxAdded = false;
/**
 * Creates a checkbox on the dispatch portal next to the search + clear buttons that allows you to disable desktop notifications if you no longer want to see them.
 * @param {string} windowLocation This is the currently captured browser url, so that the url doesn't change while we're in the middle of running our logic.
 */
function AddEnableNotificationsCheckbox(windowLocation)
{
    // We only show notifications on the dispatch portal, so only show this button there.
    if (!windowLocation.includes("DispatchSchedule"))
    {
        return;
    }

    if (notificationsCheckboxAdded)
    {
        return;
    }

    // Creating checkbox.  Defaults to notifications enabled when loading the page, that then require the user to disable them if they don't want notifications anymore.
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "notifications-enabled-checkbox";
    checkbox.checked = true;
    checkbox.style.marginLeft = "150px";
    checkbox.style.marginTop = "5px";
    checkbox.style.marginRight = "5px";

    const label = document.createElement("label");
    label.htmlFor = "notifications-enabled-checkbox";
    label.innerText = "Notifications Enabled";
    label.title = "Enables/Disables desktop notifications when tickets are added/changed";

    // Inserting it after the clear button
    const clearButton = document.querySelector(".cw-toolbar-clear");
    clearButton.after(checkbox);
    checkbox.after(label);

    notificationsCheckboxAdded = true;
    console.log("added notifications checkbox");
}

// TODO give a better name
class TableRow
{
    constructor(ticketNum, status, lastUpdate)
    {
        this.ticketNum = ticketNum;
        this.status = status;
        this.lastUpdate = lastUpdate;
    }
}

// #endregion

// Creates a promise that can be awaited in order to wait N seconds
function delay(seconds)
{
    return new Promise(resolve => setTimeout(resolve, seconds * 1000));
}

async function TrySetupGridObserver()
{
    // Capturing the window location,  because it can change on us while these functions run.  Since these functions conditionally depend on knowing what page we're on,
    // having them change from underneath us can produce unexpected results.
    const windowLocation = window.location.href;

    // Setting up observer on grid view.  Will retry until we find it.
    // Only want to run on Dispatch Portal, Ticket Search, or Service Board pages
    if (windowLocation.includes("DispatchSchedule")
        || windowLocation.includes("ServiceSearchList")
        || windowLocation.includes("ServiceBoard")
        || windowLocation.includes("ContactServiceList")
        || windowLocation.includes("CompanyServiceList")
        || windowLocation.includes("routeTo=CompanyFV")
        || windowLocation.includes("routeTo=ContactFV"))
    {
        console.log("Trying to setup grid view observer...");

        let target;
        while (!(target = document.querySelector(".GMDB3DUBBXF.mm_grid")))
        {
            await delay(1);
        }
        // Sets up actions that run anytime the grid updates
        const observer = new MutationObserver(() =>
        {
            AddLinksToTableRows();
            MonitorBoardTickets();
        });
        observer.observe(target, { childList: true, subtree: true });
        console.log("Observing grid view for changes...");

        // Run these once on page load
        AddLinksToTableRows();
        MonitorBoardTickets();
        AddEnableNotificationsCheckbox(windowLocation);

        // Setting automatic search button clicker, to make sure that the grid is being updated even if the dispatch portal isn't the currently focused tab.
        // Currently clicks every 10 minutes.
        setInterval(() =>
        {
            const searchButton = document.querySelector(".cw-toolbar-search.cw-ml-search-button");
            searchButton.click();
        }, 10 * 60 * 1000);
    }
}

// Otherwise we will need to do the initial setup, like when we open a new tab
TrySetupGridObserver();