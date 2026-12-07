// Declutter: hide parts of Discord you don't use. Pure CSS; each plugin lists what it hides, and the
// Plugins page shows whether that has been found on screen. Buttons are matched by their accessible
// label (English client), which Discord keeps stable far longer than its class names.
(function () {
    const { defineCssPlugin } = iDiscord;
    const P = prefix => `:is([class^="${prefix}_"],[class*=" ${prefix}_"])`; // stable class prefix
    const label = l => `[aria-label="${l}"]`;

    function hide(name, displayName, description, selectors, extraCss) {
        const sel = selectors.join(",\n");
        defineCssPlugin({
            name, displayName, description, category: "Declutter", defaultEnabled: false,
            checks: selectors,
            css: `${sel} { display: none !important; }\n${extraCss || ""}`
        });
    }

    // Message box buttons
    hide("HideGiftButton", "Hide Gift Button", "Removes the gift button from the message box.",
        [`button${label("Send a gift")}`, `[class*="buttons_"] ${label("Send a gift")}`]);
    hide("HideGifButton", "Hide GIF Button", "Removes the GIF button from the message box.",
        [`button${label("Open GIF picker")}`]);
    hide("HideStickerButton", "Hide Sticker Button", "Removes the sticker button from the message box.",
        [`button${label("Open sticker picker")}`]);
    hide("HideEmojiButton", "Hide Emoji Button", "Removes the emoji button from the message box. Typing :name: still works.",
        [`button${label("Select emoji")}`]);
    hide("HideAppsButton", "Hide Apps Button", "Removes the apps button from the message box.",
        [`[class*="channelTextArea_"] button${label("Apps")}`, `[class*="channelTextArea_"] ${label("Apps")}`]);
    hide("HideAttachButton", "Hide Upload Button", "Removes the + upload button from the message box. Drag and drop and paste still upload.",
        [`[class*="attachWrapper_"]`, `button${label("Upload a File or Send Invites")}`]);

    // Top bar and window
    hide("HideHelpButton", "Hide Help Button", "Removes the help button from the top bar.",
        [`a[href^="https://support.discord.com"]${label("Help")}`, `${label("Help")}[class*="clickable"]`, `[class*="trailing_"] ${label("Help")}`]);
    hide("HideInboxButton", "Hide Inbox Button", "Removes the inbox button from the top bar.",
        [`[class*="trailing_"] ${label("Inbox")}`, `[class*="toolbar_"] ${label("Inbox")}`]);
    hide("HideUpdateButton", "Hide Update Button", "Removes the green update-ready arrow from the top bar. Updates still install when you restart.",
        [`[class*="trailing_"] ${label("Update Ready!")}`, `[class*="trailing_"] ${label("Update ready")}`]);

    // Channel header buttons
    hide("HideThreadsButton", "Hide Threads Button", "Removes the threads button from channel headers.",
        [`[class*="toolbar_"] ${label("Threads")}`]);
    hide("HidePinsButton", "Hide Pins Button", "Removes the pinned messages button from channel headers.",
        [`[class*="toolbar_"] ${label("Pinned Messages")}`]);
    hide("HideNotificationButton", "Hide Mute Button", "Removes the notification settings button from channel headers.",
        [`[class*="toolbar_"] ${label("Notification Settings")}`]);
    hide("HideCallButtons", "Hide Call Buttons", "Removes the voice and video call buttons from DM headers.",
        [`[class*="toolbar_"] ${label("Start Voice Call")}`, `[class*="toolbar_"] ${label("Start Video Call")}`]);
    hide("HideAddFriendsToDm", "Hide Add Friends to DM", "Removes the add-friends button from DM headers.",
        [`[class*="toolbar_"] ${label("Add Friends to DM")}`]);
    hide("HideChannelTopic", "Hide Channel Topic", "Removes the channel description from the channel header.",
        [`section[class*="title_"] ${P("topic")}`, `[class*="upperContainer_"] ${P("topic")}`]);

    // Server rail
    hide("HideAddServerButton", "Hide Add a Server", "Removes the add-server button from the server list.",
        [`[data-list-item-id="guildsnav___create-join-button"]`, `${label("Add a Server")}`]);
    hide("HideDiscoverButton", "Hide Discover Button", "Removes the discover button from the server list.",
        [`[data-list-item-id="guildsnav___guild-discover-button"]`, `${label("Discover")}[class*="listItem"]`]);
    hide("HideDownloadAppsButton", "Hide Download Apps", "Removes the download-apps button from the server list.",
        [`[data-list-item-id="guildsnav___app-download-button"]`, `${label("Download Apps")}`]);

    // DM list links
    hide("HideNitroTab", "Hide Nitro Tab", "Removes the Nitro link from the top of the direct messages list.",
        [`a[href="/store"]`, `[data-list-item-id*="___nitro"]`]);
    hide("HideShopTab", "Hide Shop Tab", "Removes the Shop link from the top of the direct messages list.",
        [`a[href="/shop"]`, `[data-list-item-id*="___shop"]`]);
    hide("HideQuests", "Hide Quests", "Removes the Quests link and Quest promotions.",
        [`a[href^="/quest-home"]`, `a[href^="/discovery/quests"]`, `[data-list-item-id*="___quests"]`, P("questsCard"), P("questPromo")]);

    // Server sidebar
    hide("HideBoostGoal", "Hide Boost Goal", "Removes the server boost goal bar from the top of the channel list.",
        [P("progressBarContainer"), P("guildBoostBar"), `[class*="premiumProgressBar"]`]);
    hide("HideServerBanners", "Hide Server Banners", "Removes the banner image at the top of server channel lists.",
        [`[class*="sidebar_"] ${P("bannerImage")}`, `[class*="sidebar_"] ${P("animatedContainer")}`],
        `[class*="sidebar_"] ${P("bannerImg")} { display: none !important; }`);
    hide("HideChannelsAndRoles", "Hide Channels & Roles", "Removes the Channels & Roles and Browse Channels rows from the channel list.",
        [`[data-list-item-id$="___channels-and-roles"]`, `[data-list-item-id$="___browse-channels"]`, `[data-list-item-id$="___guild-home"]`]);
    hide("HideServerEvents", "Hide Events Row", "Removes the Events row from the top of the channel list.",
        [`[data-list-item-id$="___upcoming-events"]`, `[data-list-item-id$="___guild-events"]`]);

    // Friends page
    hide("HideActiveNow", "Hide Active Now", "Removes the Active Now column from the Friends page.",
        [P("nowPlayingColumn")]);

    // People and profiles
    hide("HideAvatarDecorations", "Hide Avatar Decorations", "Removes decorations around everyone's avatars.",
        [P("avatarDecoration"), `img[src*="/avatar-decoration-presets/"]`]);
    hide("HideNameplates", "Hide Nameplates", "Removes the animated nameplate backgrounds behind names in member and DM lists.",
        [P("nameplated"), `[class*="nameplate"]`, `img[src*="/collectibles/nameplates/"]`, `video[src*="/collectibles/nameplates/"]`]);
    hide("HideProfileEffects", "Hide Profile Effects", "Removes animated effects that play over profiles.",
        [P("profileEffects"), `img[src*="/profile-effects/"]`]);
    hide("HideRoleIcons", "Hide Role Icons", "Removes role icons next to names in chat and the member list.",
        [P("roleIcon"), `img[class*="roleIcon"]`]);
    hide("HideServerTags", "Hide Server Tags", "Removes server tags (the small tag badge next to names).",
        [P("chipletContainerInner"), P("clanTag"), `[class*="chipletContainer"]`]);
    hide("HideAppTags", "Hide App Tags", "Removes the APP label next to bots.",
        [P("botTag"), P("botTagCozy"), P("botTagCompact")]);
    hide("HideMemberActivity", "Hide Member Activity", "Removes “Playing” and status lines under names in the member list.",
        [`[class*="membersWrap_"] ${P("subText")}`, `[class*="membersWrap_"] ${P("activity")}`]);
    hide("HideTypingIndicator", "Hide Typing Indicator", "Removes “so-and-so is typing” under the message box.",
        [`form ${P("typing")}`, `[class*="channelBottomBarArea_"] ${P("typing")}`]);
    hide("HideNewBadges", "Hide NEW Badges", "Removes the red NEW badges on new features.",
        [P("newBadge"), `[class*="textBadge_"][class*="newBadge"]`]);

    // Messages
    hide("HideBlockedMessages", "Hide Blocked Messages", "Removes the “blocked message” bars entirely, instead of showing a collapsed row.",
        [P("blockedSystemMessage"), `[class*="groupStart_"]${P("blocked")}`, `${P("messageListItem")}:has(${P("blockedSystemMessage")})`]);
    hide("HideSuperReactionEffects", "Hide Super Reaction Effects", "Stops the big animations that play when someone adds a super reaction.",
        [P("effectsWrapper"), P("burstGlow"), `[class*="superReaction"]`]);
    hide("HideStickers", "Hide Stickers in Chat", "Removes stickers people send. The rest of their message still shows.",
        [P("stickerAsset"), `[class*="messageContent_"] ~ ${P("container")} ${P("stickerAsset")}`]);
    hide("HideEmbedImages", "Hide Link Preview Images", "Link previews show text only, without the large image or thumbnail.",
        [`${P("embedFull")} ${P("embedImage")}`, `${P("embedFull")} ${P("embedThumbnail")}`]);

    // Voice
    hide("HideSoundboardButton", "Hide Soundboard Button", "Removes the soundboard button from the voice panel.",
        [`button${label("Open Soundboard")}`, label("Soundboard")]);
    hide("HideActivitiesButton", "Hide Activities Button", "Removes the Start an Activity button from voice.",
        [`button${label("Start An Activity")}`, `button${label("Start an Activity")}`]);

    // Upsells
    hide("HideNitroUpsells", "Hide Nitro Upsells", "Removes “Get Nitro” prompts and banners around the app.",
        [P("upsell"), P("premiumUpsell"), `[class*="nitroUpsell"]`, `[class*="UpsellBanner"]`]);
})();
